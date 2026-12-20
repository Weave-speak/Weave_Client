// Packs kept on this device.
//
// IndexedDB, because it is the one store that holds a few megabytes of binary in the
// Electron renderer, the Android WebView and a browser alike — no native code, nothing to
// keep in step between the three builds. One record per pack: the cleaned zip exactly as
// the server sent it, and enough about it to list it without opening it.
//
// Keyed by the server the pack came from AND its id, because the choice of skin is one for
// the whole app while packs are a server's: two servers may each have a "midnight-amp", and
// they need not be the same skin.
//
// The other half is a small synchronous cache in localStorage (see boot below): the
// compiled stylesheet of the active skin, so the next launch paints in it before IndexedDB
// has even opened.

import { createStorage } from '../platform/index.js';

const DB = 'weave-themes';
const STORE = 'packs';
const prefs = createStorage('theme');

const keyOf = (origin, id) => `${origin}|${id}`;

let opening = null;
function db() {
    if (typeof indexedDB === 'undefined') return Promise.reject(new Error('No IndexedDB here.'));
    opening ??= new Promise((resolve, reject) => {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { opening = null; reject(req.error); };
    });
    return opening;
}

async function tx(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const result = fn(t.objectStore(STORE));
        t.oncomplete = () => resolve(result?.result ?? result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
    });
}

/** Every pack on this device, without the zips. */
export async function listInstalled() {
    try {
        const all = await tx('readonly', (s) => s.getAll());
        return (all ?? []).map(({ zip, ...meta }) => meta);
    } catch {
        return [];
    }
}

export const getPack = (origin, id) => tx('readonly', (s) => s.get(keyOf(origin, id))).catch(() => null);

export function putPack({ origin, id, rev, name, scheme, serverName = '', zip }) {
    return tx('readwrite', (s) => s.put({ key: keyOf(origin, id), origin, id, rev, name, scheme, serverName, zip, savedAt: Date.now() }));
}

export const deletePack = (origin, id) => tx('readwrite', (s) => s.delete(keyOf(origin, id))).catch(() => {});

/**
 * What this device has chosen. One choice for the whole app:
 *   { mode: 'server-default' }       whatever the current server's admins chose (the start)
 *   { mode: 'builtin' }               Weave's own look, always
 *   { mode: 'pack', origin, id }      one downloaded pack, wherever it came from
 */
export function readChoice() {
    const c = prefs.get('choice', null);
    if (c?.mode === 'builtin' || c?.mode === 'server-default') return { mode: c.mode };
    if (c?.mode === 'pack' && typeof c.origin === 'string' && typeof c.id === 'string') return c;
    return { mode: 'server-default' };
}
export const writeChoice = (choice) => prefs.set('choice', choice);

/** Whether skin scripts may run at all on this device. On unless somebody said otherwise. */
export const scriptsAllowed = () => prefs.get('scripts', true) !== false;
export const setScriptsAllowed = (on) => prefs.set('scripts', Boolean(on));

/**
 * The start-up cache: the compiled stylesheet with every pack file reference blanked, the
 * scheme and the window colours. Applied synchronously before the first paint; the images,
 * fonts and icons follow from IndexedDB a moment later.
 */
export const readBoot = () => prefs.get('boot', null);
export const writeBoot = (boot) => prefs.set('boot', boot);
export const clearBoot = () => prefs.remove('boot');

/** The rev of the server default this device last applied, per server. */
export const readSeenDefault = (origin) => prefs.get(`default:${origin}`, null);
export const writeSeenDefault = (origin, value) => prefs.set(`default:${origin}`, value);
