// A skin pack, turned into what the page needs: one stylesheet, an icon map, a few numbers
// for the canvases and the list of widgets to start.
//
// Pure. No DOM, no storage, no network — so every rule in here is a test in
// test/theme-compile.test.js rather than something found out on somebody's screen.

import { PARTS, PROTECTED_PARTS, REGIONS, validateManifest } from './schema.js';
import { cleanSvg } from './svg.js';

/**
 * The element(s) each region is, in the shell as rendered. A custom layout flattens the
 * shell's own wrappers (display: contents) and places these directly on one grid.
 */
export const REGION_SELECTORS = Object.freeze({
    titlebar: '.titlebar',
    rail: '.rail',
    server: '.sidebar-head',
    search: '.sidebar-search',
    rooms: '#roomScroll',
    controls: '#selfBarSlot',
    'room-head': '.room-head',
    stage: '#stageSlot',
    timeline: '.timeline, .bubbles-layer',
    notice: '.voice-notice-slot',
    composer: '.composer-wrap',
    widget: '.skin-widget-slot',
});

/** The wrappers a custom layout dissolves so their children can sit on the window's grid. */
const WRAPPERS = '.app-body, .app-body > .sidebar, .app-body > .room';

/**
 * Rules no skin can outvote.
 *
 * In a cascade layer, and !important. Layered !important declarations beat every
 * unlayered !important one — the skin's stylesheet is unlayered — and skin.css may not
 * declare a layer of its own (the server refuses it, and so does checkSkinCss below). So
 * whatever specificity or !important a skin throws at these, it loses.
 */
export function guardCss() {
    const sel = PROTECTED_PARTS.map((p) => `[data-part="${p}"]:not([hidden])`).join(',\n');
    return `@layer weave-guard {
${sel} {
    visibility: visible !important;
    opacity: 1 !important;
    pointer-events: auto !important;
    min-width: 24px !important;
    min-height: 24px !important;
    clip-path: none !important;
    mask: none !important;
    filter: none !important;
}
.theme-notice {
    display: flex !important; visibility: visible !important; opacity: 1 !important;
    position: fixed !important; left: 50% !important; bottom: 24px !important; transform: translateX(-50%) !important;
    z-index: 2147483000 !important; background: #1a1730 !important; color: #eceaf5 !important;
    filter: none !important; clip-path: none !important;
}
.theme-notice * { visibility: visible !important; color: inherit !important; }
:focus-visible { outline: 2px solid var(--focus-line, #a78bfa) !important; }
@media (prefers-reduced-motion: reduce) {
    html.skin-active *, html.skin-active *::before, html.skin-active *::after { animation: none !important; transition: none !important; }
}
html.skin-still *, html.skin-still *::before, html.skin-still *::after { animation: none !important; }
}`;
}

/**
 * The second look at a stylesheet the server already cleaned.
 *
 * The server parses skin.css properly (css-tree) and writes back only what it understood,
 * with every url() rewritten to `url("pack:<path>")`. This does not re-parse; it refuses
 * anything that could only be there if that did not happen — so a server that was
 * replaced or compromised still cannot make a client load something from outside the pack.
 */
export function checkSkinCss(css, files = []) {
    if (typeof css !== 'string') return { ok: true, problems: [] };
    const problems = [];
    if (css.includes('\\')) problems.push('backslash escapes');
    if (/@import|@layer|@namespace/i.test(css)) problems.push('@import, @layer or @namespace');
    if (/(image-set|cross-fade|element|paint|expression|env)\s*\(/i.test(css)) problems.push('a function that can load or read');
    if (/behavior\s*:|binding\s*:/i.test(css)) problems.push('a legacy behaviour hook');
    for (const m of css.matchAll(/url\(\s*([^)]*)\)/gi)) {
        const inner = m[1].trim();
        const target = /^"pack:([^"]+)"$/.exec(inner)?.[1];
        if (!target || (files.length && !files.includes(target))) problems.push(`url(${inner.slice(0, 40)})`);
    }
    return { ok: problems.length === 0, problems };
}

/** Default track sizes for a layout that did not give its own. */
function tracks(areas) {
    const grid = areas.map((r) => r.split(' '));
    const cols = grid[0].map((_, x) => {
        const names = new Set(grid.map((r) => r[x]));
        if ([...names].every((n) => n === 'rail' || n === '.')) return 'var(--rail-w)';
        if ([...names].some((n) => ['timeline', 'stage', 'room-head', 'composer', 'notice'].includes(n))) return 'minmax(0, 1fr)';
        if ([...names].every((n) => ['server', 'search', 'rooms', 'controls', '.', 'widget'].includes(n))) return 'var(--sidebar-w)';
        return 'minmax(0, 1fr)';
    });
    const rows = grid.map((r) => (r.some((n) => n === 'timeline' || n === 'rooms') ? 'minmax(0, 1fr)' : 'auto'));
    return { columns: cols.join(' '), rows: rows.join(' ') };
}

/** The CSS for one app's layout, or '' for the built-in one. */
export function layoutCss(layout) {
    if (!layout || layout === 'default') return '';
    const placed = new Set(layout.areas.join(' ').split(' ').filter((n) => n !== '.'));
    const t = tracks(layout.areas);
    const lines = [
        `.app-shell { display: grid; grid-template-areas: ${layout.areas.map((r) => `"${r}"`).join(' ')};`
            + ` grid-template-columns: ${layout.columns ?? t.columns}; grid-template-rows: ${layout.rows ?? t.rows}; gap: var(--s-2); }`,
        `${WRAPPERS} { display: contents; }`,
        // The room's living background loses the box it was positioned in; it takes the
        // whole window instead, still behind everything.
        '.app-body > .room > .room-bg { position: fixed; inset: 0; }',
        '.drawer-scrim { display: none; }',
    ];
    for (const region of REGIONS) {
        const sel = REGION_SELECTORS[region];
        // !important because the base sheet places some of these by row and column with
        // more specific selectors (.room > .timeline), and those longhands would win.
        if (placed.has(region)) lines.push(`${sel} { grid-area: ${region} !important; min-width: 0; min-height: 0; }`);
        else if (region !== 'widget') lines.push(`${sel} { display: none !important; }`);
    }
    if (placed.has('widget')) lines.push('.skin-widget-slot { display: grid; }');
    return lines.join('\n');
}

/**
 * Compile a cleaned pack for one app.
 *
 * `pack` is { manifest (raw skin.json object), css (cleaned skin.css or ''), icons ({ name:
 * svg }), files ([paths]) }. Returns null and the reasons when the pack should not be
 * applied at all; otherwise everything apply.js needs, still holding `pack:` references
 * that apply.js swaps for blob: URLs once the files are loaded.
 */
export function compilePack(pack, { app = 'desktop' } = {}) {
    const files = pack.files ?? [];
    const checked = validateManifest(pack.manifest, { files });
    if (!checked.ok) return { ok: false, problems: checked.errors };
    const m = checked.manifest;
    if (!m.targets.includes(app)) return { ok: false, problems: [`made for ${m.targets.join(' and ')}, not ${app}`] };

    const css = pack.css ?? '';
    const guard = checkSkinCss(css, files);
    if (!guard.ok) return { ok: false, problems: guard.problems.map((p) => `skin.css: ${p}`) };

    const tokenCss = Object.entries(m.tokens).map(([k, v]) => `--${k}: ${v};`).join(' ');
    const hideCss = m.hide.length
        ? `${m.hide.map((p) => `[data-part="${p}"]`).join(', ')} { display: none !important; }`
        : '';
    const sheet = [
        guardCss(),
        `:root { ${tokenCss} color-scheme: ${m.scheme}; }`,
        layoutCss(m.layout[app]),
        hideCss,
        css,
    ].filter(Boolean).join('\n\n');

    const icons = {};
    for (const [name, svg] of Object.entries(pack.icons ?? {})) {
        const clean = cleanSvg(svg);
        if (clean) icons[name] = clean;
    }

    return {
        ok: true,
        problems: [],
        warnings: checked.warnings,
        id: m.id,
        name: m.name,
        scheme: m.scheme,
        css: sheet,
        icons,
        canvas: {
            warpHue: m.canvas.warpHue ?? null,
            webHue: m.canvas.webHue ?? null,
            lightness: m.canvas.lightness ?? 0,
            loom: m.canvas.loom ?? 'on',
            background: m.canvas.background ?? 'on',
            scene: m.canvas.scene ?? 'strands',
        },
        effects: m.effects,
        widgets: m.widgets,
        colours: { ...m.tokens },
        chrome: chromeOf(m),
    };
}

/** What the native window needs to match: its background, and the title bar's symbols. */
export function chromeOf(m) {
    const t = m.tokens ?? {};
    const hex = (v) => (/^#[0-9a-f]{6}$/i.test(v ?? '') ? v : null);
    const fromTriplet = (v) => (v ? `#${v.split(' ').map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : null);
    return {
        scheme: m.scheme,
        background: hex(t['bg-void']) ?? fromTriplet(t['bg-void-rgb']) ?? (m.scheme === 'light' ? '#f4f3fa' : '#08070f'),
        symbols: hex(t['ink-dim']) ?? (m.scheme === 'light' ? '#4b4766' : '#9691b0'),
    };
}

/** The parts the protected check looks at, as selectors. */
export const protectedSelectors = () => PROTECTED_PARTS.map((p) => `[data-part="${p}"]`);

/** Exported for the docs generator and the tests: every part and where it is. */
export const partsList = () => Object.entries(PARTS).map(([name, where]) => ({ name, where }));
