// Themes and skins: which one is on, keeping it current, and the buttons that change it.
//
// The one place that decides. Settings asks it for a list and tells it what was pressed;
// the room hands it the socket's `themes:changed`; start-up asks it to paint the cached
// skin before anything else. Everything below it — compiling, cleaning, storing, putting a
// stylesheet on the page — is a separate, simpler module.
//
// The choice is one for the whole app (see store.js), and starts as "the server default":
// whatever this server's administrators picked, downloaded and applied by itself. Somebody
// who picks a theme keeps it. A theme an administrator removes disappears for everyone: the
// next time the app hears from that server, its copy is deleted, and anybody using it goes
// back to the server default.

import { platform } from '../platform/index.js';
import { compilePack } from './compile.js';
import { openPack } from './pack.js';
import {
    applyBoot, applySkin, removeSkin, activeSkin, protectedProblems, setSkinMotion,
} from './apply.js';
import { setWidgetHost } from './script-host.js';
import { throwSnowball, clearSnowballs } from '../ui/snowball.js';
import {
    listInstalled, getPack, putPack, deletePack, readChoice, writeChoice,
    scriptsAllowed, setScriptsAllowed, readBoot, writeBoot, clearBoot,
} from './store.js';

const BUILTIN_CHROME = Object.freeze({ scheme: 'dark', background: '#08070f', symbols: '#9691b0' });

/** Which shape of the app this is. A skin says which it was made for. */
export const appShape = () => (platform.target === 'mobile' ? 'phone' : 'desktop');

// Safe mode: this session only, the built-in look, whatever is chosen. Held at module level
// because it must outlive sign-out and survive into the next room.
let safeMode = false;

// The snowball a skin opens with. Once each time Weave starts, as soon as the skin is on: from
// the start-up cache normally, or when it is first put on. Never again until the next start,
// so signing out and in, or an administrator changing a theme, does not throw another.
let opened = false;
function openWith(effects) {
    if (opened || !effects?.includes?.('snowball')) return;
    opened = true;
    // A moment for the window to be on screen, or it would hit before anybody saw it thrown.
    setTimeout(() => { if (!safeMode) throwSnowball({ centred: true }); }, 500);
}

/** Tell the native window what colour to be. Quietly nothing where there is no window. */
function setChrome(chrome) {
    try { platform.theme?.setChrome?.(chrome ?? BUILTIN_CHROME); } catch { /* cosmetic */ }
}

/**
 * Before the first paint: the cached skin, or nothing. And the two ways out of a skin that
 * has gone wrong — holding Shift while Weave starts, or Ctrl+Shift+0 at any time — both of
 * which switch to the built-in look for this session without forgetting the choice.
 */
export function bootTheme() {
    const enterSafeMode = () => {
        if (safeMode) return;
        safeMode = true;
        clearSnowballs();
        removeSkin();
        setChrome(BUILTIN_CHROME);
        try { window.dispatchEvent(new CustomEvent('weave:theme-safe-mode')); } catch { /* no DOM */ }
    };
    const started = Date.now();
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Shift' && Date.now() - started < 2500) enterSafeMode();
        if (e.ctrlKey && e.shiftKey && (e.key === '0' || e.code === 'Digit0')) enterSafeMode();
    });
    // The phone's "Open with default theme" shortcut. Its answer comes back asynchronously
    // there, so the cached skin is shown meanwhile and taken off if the answer is yes.
    let asked = false;
    try { asked = platform.theme?.consumeSafeMode?.() ?? false; } catch { /* no bridge */ }
    if (asked === true) { safeMode = true; return; }
    const boot = readBoot();
    if (boot && applyBoot(boot)) {
        setChrome(boot.chrome);
        openWith(boot.effects);
    }
    if (asked && typeof asked.then === 'function') {
        asked.then((yes) => { if (yes) enterSafeMode(); }).catch(() => {});
    }
}

export const inSafeMode = () => safeMode;

/**
 * One server's themes, for one signed-in session.
 *
 * `onNotice(text)` is how a sentence reaches the person (a theme removed, a skin refused).
 * `onChange()` is called whenever what settings would draw has changed.
 */
export function createThemes({ api, server, features = [], isAdmin = false, onNotice = () => {} }) {
    const origin = server?.origin ?? api.origin;
    const available = features.includes('module.themes');
    const app = appShape();
    // Served by a Weave server, the page forbids inline script; widgets run in its own page.
    setWidgetHost(platform.servedByWeave && typeof location !== 'undefined'
        ? `${location.origin}/api/themes/widget-host` : null);
    const listeners = new Set();
    const refused = new Set();   // `${key}@${rev}` that failed the protected check this session
    let widgetSource = null;

    const state = {
        loading: available,
        error: null,
        list: [],                // what this server offers
        defaultId: null,         // the server default, or null for the built-in look
        etag: null,
        installed: [],           // every pack on this device, from any server
        busy: null,              // id of a pack being downloaded or applied
        trying: null,            // name of a pack an administrator is trying on this device
        admin: { busy: false, error: null, notice: null, warnings: [] },
    };

    const changed = () => { for (const fn of listeners) { try { fn(); } catch { /* a listener's problem */ } } };

    async function refreshInstalled() {
        state.installed = await listInstalled();
    }

    async function fetchList() {
        const res = await api.request('GET', '/api/themes', { raw: true, headers: state.etag ? { 'If-None-Match': state.etag } : {} });
        if (res.status === 304) return false;
        if (!res.ok) throw new Error(`The theme list could not be loaded (${res.status}).`);
        const data = await res.json();
        state.list = Array.isArray(data.themes) ? data.themes : [];
        state.defaultId = data.default?.id ?? null;
        state.etag = res.headers.get('ETag');
        return true;
    }

    /** Packs from this server that it no longer offers are deleted, everywhere they are in use. */
    async function dropRemoved() {
        const offered = new Set(state.list.map((t) => t.id));
        const choice = readChoice();
        for (const rec of state.installed.filter((r) => r.origin === origin && !offered.has(r.id))) {
            await deletePack(origin, rec.id);
            if (choice.mode === 'pack' && choice.origin === origin && choice.id === rec.id) {
                writeChoice({ mode: 'server-default' });
                onNotice(`The theme "${rec.name}" was removed by this server's administrators, so Weave is back on the default theme.`);
            }
        }
        await refreshInstalled();
    }

    async function download(entry) {
        const blob = await api.fetchBlob(`/api/themes/${encodeURIComponent(entry.id)}/${encodeURIComponent(entry.rev)}`);
        await putPack({ origin, id: entry.id, rev: entry.rev, name: entry.name, scheme: entry.scheme, serverName: server?.label ?? '', zip: blob });
        await refreshInstalled();
        return getPack(origin, entry.id);
    }

    /** What the choice means right now: a pack to show, or null for the built-in look. */
    function target() {
        const choice = readChoice();
        if (choice.mode === 'builtin') return null;
        if (choice.mode === 'pack') return { origin: choice.origin, id: choice.id };
        return state.defaultId ? { origin, id: state.defaultId } : null;
    }

    async function showBuiltin() {
        removeSkin();
        clearBoot();
        setChrome(BUILTIN_CHROME);
    }

    async function applyRecord(rec, { preview = false, force = false } = {}) {
        const key = `${rec.origin}|${rec.id}`;
        if (refused.has(`${key}@${rec.rev}`)) return false;
        if (!preview && !force && activeSkin()?.key === `${key}@${rec.rev}`) return true;
        let pack;
        try {
            pack = openPack(new Uint8Array(await rec.zip.arrayBuffer()));
        } catch (err) {
            onNotice(`The theme "${rec.name}" could not be opened: ${err.message}`);
            return false;
        }
        const compiled = compilePack(pack, { app });
        if (!compiled.ok) {
            onNotice(`The theme "${rec.name}" cannot be used here: ${compiled.problems[0]}`);
            return false;
        }
        const boot = applySkin(compiled, pack, {
            key: `${key}@${rec.rev}`,
            allowScripts: scriptsAllowed(),
            widgetSource: () => widgetSource?.(),
        });
        if (!preview) writeBoot({ ...boot, rev: rec.rev });
        openWith(boot.effects);
        setChrome(boot.chrome);
        // Promised, then checked: the controls nobody may lose have to be usable.
        afterLayout(() => verify(`${key}@${rec.rev}`, rec.name, preview));
        return true;
    }

    function verify(key, name, preview) {
        if (activeSkin()?.key !== key) return;
        const problems = protectedProblems();
        if (problems === null) { setTimeout(() => verify(key, name, preview), 600); return; }
        if (!problems.length) return;
        refused.add(key);
        removeSkin();
        setChrome(BUILTIN_CHROME);
        if (!preview) clearBoot();
        onNotice(`The theme "${name}" hid controls that must stay usable (${problems.join(', ')}), so Weave is showing the default look instead.`);
        changed();
    }

    /** Put on whatever the choice says. Downloads first when the server has a newer copy. */
    async function resolve() {
        if (safeMode) return;
        const t = target();
        if (!t) { await showBuiltin(); return; }
        const listed = t.origin === origin ? state.list.find((x) => x.id === t.id) : null;
        let rec = await getPack(t.origin, t.id);
        if (listed && (!rec || rec.rev !== listed.rev)) {
            state.busy = listed.id; changed();
            try { rec = await download(listed); } catch { /* the copy we have, if any, still applies */ }
            state.busy = null;
        }
        if (!rec) { await showBuiltin(); return; }
        const ok = await applyRecord(rec);
        if (!ok) await showBuiltin();
    }

    async function sync() {
        await refreshInstalled();
        if (!available) { state.loading = false; changed(); await resolve(); return; }
        try {
            await fetchList();
            state.error = null;
            await dropRemoved();
        } catch (err) {
            state.error = err?.message ?? 'The theme list could not be loaded.';
        }
        state.loading = false;
        changed();
        await resolve();
        changed();
    }

    return {
        get state() { return state; },
        get origin() { return origin; },
        get available() { return available; },
        get app() { return app; },
        get choice() { return readChoice(); },
        get scriptsAllowed() { return scriptsAllowed(); },
        get safeMode() { return safeMode; },
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

        sync,

        /** The socket said the list changed. Only refetched when the tag really differs. */
        onServerMessage(msg) {
            if (msg?.type !== 'themes:changed') return;
            if (msg.etag && msg.etag === state.etag) return;
            sync().catch(() => {});
        },

        /** What widgets are fed. The room provides it; nothing else knows who is speaking. */
        setWidgetSource(fn) { widgetSource = fn; },
        setMotion(run) { setSkinMotion({ run }); },

        /** After the room has drawn its shell: the protected check needs real buttons. */
        verifyNow() {
            const a = activeSkin();
            if (a) afterLayout(() => verify(a.key, a.name, false));
        },

        async choose(choice) {
            writeChoice(choice);
            safeMode = false;
            state.trying = null;
            await resolve();
            changed();
        },

        async download(id) {
            const entry = state.list.find((t) => t.id === id);
            if (!entry) return;
            state.busy = id; changed();
            try { await download(entry); } catch (err) { onNotice(err?.message ?? 'The theme could not be downloaded.'); }
            state.busy = null; changed();
        },

        async remove(packOrigin, id) {
            await deletePack(packOrigin, id);
            const c = readChoice();
            if (c.mode === 'pack' && c.origin === packOrigin && c.id === id) writeChoice({ mode: 'server-default' });
            await refreshInstalled();
            await resolve();
            changed();
        },

        async setScripts(on) {
            setScriptsAllowed(on);
            const a = activeSkin();
            if (a) {
                const [k] = a.key.split('@');
                const [o, ...rest] = k.split('|');
                const rec = await getPack(o, rest.join('|'));
                // Applied again in full: the widgets start or stop, nothing else changes.
                if (rec) await applyRecord(rec, { force: true });
            }
            changed();
        },

        // ── administrators ───────────────────────────────────────────────────
        async adminUpload(file) {
            if (!isAdmin) return;
            state.admin = { busy: true, error: null, notice: null, warnings: [] }; changed();
            try {
                const reply = await api.uploadTheme(file);
                state.admin.notice = `${reply.replaced ? 'Replaced' : 'Added'} "${reply.name}".`;
                state.admin.warnings = reply.warnings ?? [];
            } catch (err) {
                state.admin.error = err?.message ?? 'The pack could not be uploaded.';
                state.admin.warnings = err?.detail?.problems ?? [];
            }
            state.admin.busy = false;
            await sync();
        },

        async adminDelete(id) {
            if (!isAdmin) return;
            try {
                await api.request('DELETE', `/api/themes/${encodeURIComponent(id)}`);
                state.admin = { ...state.admin, error: null, notice: 'Removed. Everybody using it goes back to the default theme.' };
            } catch (err) {
                state.admin = { ...state.admin, error: err?.message ?? 'The theme could not be removed.' };
            }
            await sync();
        },

        async adminSetDefault(id) {
            if (!isAdmin) return;
            try {
                await api.request('PUT', '/api/themes/default', { body: { id: id ?? null } });
                state.admin = { ...state.admin, error: null, notice: id ? 'That is now the server default.' : 'The server default is now Weave\'s own look.' };
            } catch (err) {
                state.admin = { ...state.admin, error: err?.message ?? 'The default could not be changed.' };
            }
            await sync();
        },

        /** Apply a server pack on this device only, without saving it as the choice. */
        async tryOnDevice(id) {
            const entry = state.list.find((t) => t.id === id);
            if (!entry) return;
            let rec = await getPack(origin, id);
            if (!rec || rec.rev !== entry.rev) rec = await download(entry);
            if (rec) { await applyRecord(rec, { preview: true }); state.trying = entry.name; }
            changed();
        },

        /** Undo a try-on: back to whatever the choice says. */
        async endTry() { state.trying = null; await resolve(); changed(); },
    };
}

/** After the browser has laid the page out with the new stylesheet. */
function afterLayout(fn) {
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f) => setTimeout(f, 16);
    raf(() => raf(() => setTimeout(fn, 50)));
}
