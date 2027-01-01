// Putting a compiled skin on the page, and taking it off again.
//
// The whole skin is ONE <style> element. Switching skins replaces its text, so the browser
// does one style recalculation and nothing is rebuilt: the shell's markup, the sockets, the
// canvases and their animations all carry on underneath. Taking a skin off removes the
// element and the page is exactly the built-in Weave again.

import { icons } from '../room/icons.js';
import { setCanvasTheme, resetCanvasTheme } from './canvas.js';
import { protectedSelectors } from './compile.js';
import { mountWidgets } from './script-host.js';

const STYLE_ID = 'weave-skin';
const BUILTIN_ICONS = { ...icons };

let urls = [];
let widgets = null;
let active = null;   // { key, name, scheme, effects }

/** Blank every pack file reference, for the start-up cache and for a skin with no files. */
export const blankPackUrls = (css) => css.replace(/url\(\s*"pack:[^"]*"\s*\)/g, 'url("data:,")');

function styleElement() {
    let el = document.getElementById(STYLE_ID);
    if (!el) {
        el = document.createElement('style');
        el.id = STYLE_ID;
        // Last in <head>, so it follows the app's own stylesheet and wins ties by order.
        document.head.append(el);
    }
    return el;
}

function setRootFlags(scheme) {
    const root = document.documentElement;
    root.classList.add('skin-active');
    root.dataset.scheme = scheme;
}

function clearRootFlags() {
    const root = document.documentElement;
    root.classList.remove('skin-active', 'skin-still');
    delete root.dataset.scheme;
}

/**
 * The start-up path: a cached stylesheet, applied synchronously before the first paint.
 * Pack files are blanked in it — blob: URLs do not survive a restart — and arrive with the
 * full apply a moment later.
 */
export function applyBoot(boot) {
    if (!boot?.css) return false;
    styleElement().textContent = boot.css;
    setRootFlags(boot.scheme ?? 'dark');
    setCanvasTheme({ ...(boot.canvas ?? {}), scheme: boot.scheme });
    return true;
}

/**
 * Apply a compiled skin with its files.
 *
 * `compiled` is compilePack()'s result; `pack` is openPack()'s, for the assets and the
 * scripts. Returns the start-up cache entry to save. Everything here is undone by
 * removeSkin(), including the icons it swapped and the URLs it made.
 */
export function applySkin(compiled, pack, { key, allowScripts = true, widgetSource = null } = {}) {
    removeSkin({ keepStyle: true });

    let css = compiled.css;
    for (const [path, asset] of Object.entries(pack.assets ?? {})) {
        const url = URL.createObjectURL(new Blob([asset.bytes], { type: asset.type }));
        urls.push(url);
        css = css.split(`url("pack:${path}")`).join(`url("${url}")`);
    }
    css = blankPackUrls(css);
    styleElement().textContent = css;
    setRootFlags(compiled.scheme);

    // The icon set is a plain object read at render time; replacing entries is all it
    // takes for the next paint to draw the skin's. The built-in ones come back on removal.
    const swapped = Object.fromEntries(Object.entries(compiled.icons ?? {})
        .filter(([name]) => name in BUILTIN_ICONS)
        .map(([name, svg]) => [name, svg.replace('<svg', `<svg data-icon="${name}"`)]));
    Object.assign(icons, BUILTIN_ICONS, swapped);
    refreshIcons();
    setCanvasTheme({ ...compiled.canvas, scheme: compiled.scheme });

    if (allowScripts && compiled.widgets.length) {
        widgets = mountWidgets(ensureWidgetSlot(), compiled.widgets, pack.scripts ?? {}, {
            source: widgetSource ?? (() => null),
            colours: compiled.colours ?? {},
        });
    }

    active = { key, name: compiled.name, scheme: compiled.scheme, effects: compiled.effects ?? [] };
    announce();
    return {
        key,
        css: blankPackUrls(compiled.css),
        scheme: compiled.scheme,
        canvas: compiled.canvas,
        effects: compiled.effects ?? [],
        chrome: compiled.chrome,
    };
}

/** Back to the built-in look. */
export function removeSkin({ keepStyle = false } = {}) {
    widgets?.stop();
    widgets = null;
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
    Object.assign(icons, BUILTIN_ICONS);
    for (const k of Object.keys(icons)) if (!(k in BUILTIN_ICONS)) delete icons[k];
    if (!keepStyle) refreshIcons();
    resetCanvasTheme();
    if (!keepStyle) {
        document.getElementById(STYLE_ID)?.remove();
        clearRootFlags();
        const had = active;
        active = null;
        if (had) announce();
    }
}

export const activeSkin = () => active;

/** Whether the skin on screen right now asks for one of the app's extras (EFFECTS in schema.js). */
export const skinHas = (effect) => Boolean(active?.effects.includes(effect));

/** Swap every icon already on the page for the current set's version of it. */
function refreshIcons() {
    if (typeof document === 'undefined') return;
    const tpl = document.createElement('template');
    for (const el of document.querySelectorAll('svg[data-icon]')) {
        const markup = icons[el.dataset.icon];
        if (!markup || el.outerHTML === markup) continue;
        tpl.innerHTML = markup;
        const next = tpl.content.firstElementChild;
        if (next) el.replaceWith(next);
    }
}

/** Widgets stop drawing whenever the window is not on screen, as the canvases do. */
export function setSkinMotion({ run }) {
    widgets?.setVisible(run);
    document.documentElement.classList.toggle('skin-still', !run && Boolean(active));
}

function ensureWidgetSlot() {
    let slot = document.querySelector('.skin-widget-slot');
    if (!slot) {
        // Not every screen renders the shell's slot (the sign-in page has none); a slot made
        // here is placed by the skin's layout like any other, and hidden when it is not.
        slot = document.createElement('div');
        slot.className = 'skin-widget-slot';
        slot.dataset.part = 'widget';
        (document.querySelector('.app-shell') ?? document.body).append(slot);
    }
    return slot;
}

function announce() {
    try { window.dispatchEvent(new CustomEvent('weave:theme-changed', { detail: { active } })); } catch { /* no DOM */ }
}

/**
 * Whether the controls nobody may lose are still usable under the active skin.
 *
 * For each protected part present on the page and not hidden by the app itself (a camera
 * button outside a room carries `hidden`), at least one instance must be on screen, at
 * least 24px each way, not invisible and not covered. Returns the parts that failed; an
 * empty list means the skin keeps its promise. Run after layout has settled.
 */
export function protectedProblems(root = document) {
    // A dialog over the app (settings, a confirmation) covers everything by design. Nothing
    // can be judged while one is open; the caller asks again once it has closed.
    if (root.querySelector('dialog[open], [aria-modal="true"]')) return null;
    const failed = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    for (const sel of protectedSelectors()) {
        const candidates = [...root.querySelectorAll(sel)]
            .filter((el) => !el.hidden && !el.closest('[hidden], .self-menu, .settings-modal'));
        if (!candidates.length) continue;
        const ok = candidates.some((el) => {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            if (r.width < 24 || r.height < 24) return false;
            if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) return false;
            if (cs.visibility === 'hidden' || Number(cs.opacity) < 0.5 || cs.display === 'none') return false;
            // Covered: what is actually at its centre must be it or inside it.
            const hit = document.elementFromPoint?.(r.left + r.width / 2, r.top + r.height / 2);
            return !hit || el === hit || el.contains(hit) || Boolean(hit.closest?.('.theme-notice'));
        });
        if (!ok) failed.push(sel.match(/"([^"]+)"/)[1]);
    }
    return failed;
}
