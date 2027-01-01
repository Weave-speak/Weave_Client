// Themes and skins on the client: the second look at a pack the server already cleaned, how
// a skin becomes one stylesheet, and the parts contract every view has to keep.
//
// The contract matters most. A skin finds what it styles by data-part, and the protected
// parts (mute, leave, settings, share, camera) are what nobody may lose — so a view that
// stops carrying them silently breaks every skin and the safety check with it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';

import { validateManifest, checkLayout, PARTS, PROTECTED_PARTS, REGIONS, swatchOf } from '../src/theme/schema.js';
import { cleanSvg } from '../src/theme/svg.js';
import { compilePack, checkSkinCss, layoutCss, guardCss, chromeOf, REGION_SELECTORS } from '../src/theme/compile.js';
import { openPack, PackError } from '../src/theme/pack.js';
import { canvasTheme, setCanvasTheme, resetCanvasTheme, shade } from '../src/theme/canvas.js';
import { selfBar, sidebar } from '../src/room/views/sidebar.js';
import { rail } from '../src/room/views/rail.js';
import { shell } from '../src/room/shell.js';
import { themesSection, adminThemesPanel } from '../src/settings/themes.js';
import { cleanChrome } from '../electron/chrome.js';

const manifest = (over = {}) => ({ format: 1, id: 'midnight-amp', name: 'Midnight Amp', scheme: 'dark', targets: ['desktop'], ...over });
const zip = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([p, d]) => [p, typeof d === 'string' ? strToU8(d) : d])));

// ── the parts contract ──────────────────────────────────────────────────────

test('every protected part is on the screen the views draw', () => {
    const markup = shell({}) + sidebar({ server: { name: 'S' }, rooms: [], me: { username: 'a' } })
        + selfBar({ username: 'a', inVoice: true });
    for (const part of PROTECTED_PARTS) {
        if (part === 'btn-share' || part === 'btn-camera' || part === 'btn-leave') continue; // drawn only in a call
        assert.match(markup, new RegExp(`data-part="${part}"`), part);
    }
});

test('unread counts and bubbles are parts a skin can find', () => {
    assert.ok('bubble' in PARTS && 'badge' in PARTS);
    assert.match(rail({ dms: [{ id: 'd', username: 'a', unread: 3 }] }), /class="rail-badge" data-part="badge"/);
    const rooms = [{ id: 'c', name: 'notes', kind: 'text', unread: 2 }];
    assert.match(sidebar({ server: { name: 'S' }, rooms, me: { username: 'a' } }), /class="room-unread" data-part="badge"/);
});

test('every region has a selector, and the shell has a widget slot', () => {
    for (const r of REGIONS) assert.ok(REGION_SELECTORS[r], r);
    assert.match(shell({}), /class="skin-widget-slot" data-part="widget"/);
});

// ── the manifest, as the client reads it ────────────────────────────────────

test('the client refuses a manifest the server would refuse', () => {
    assert.equal(validateManifest(manifest({ hide: ['btn-leave'] })).ok, false);
    assert.equal(validateManifest(manifest({ tokens: { ink: 'url(https://x/y)' } })).ok, false);
    assert.ok(validateManifest(manifest()).ok);
    assert.deepEqual(checkLayout({ areas: ['titlebar titlebar', 'controls timeline'] }, 'l'), []);
    assert.equal(swatchOf({ tokens: {} }).length, 5);
});

test('icons are rebuilt from allowed parts only', () => {
    const out = cleanSvg('<svg viewBox="0 0 24 24" onload="x()"><script>1</script><path d="M1 1" fill="url(http://x)"/></svg>');
    assert.ok(out);
    assert.doesNotMatch(out, /onload|script|http/);
});

// ── the second look at skin.css ─────────────────────────────────────────────

test('a stylesheet that could only come from a broken server is refused', () => {
    assert.ok(checkSkinCss('.rail { background: url("pack:images/a.png") }', ['images/a.png']).ok);
    for (const bad of [
        '.rail { background: url(https://evil.example/x.png) }',
        '@import "x.css";',
        '.rail { background: url("pack:images/missing.png") }',
        '@layer weave-guard { * { display: none } }',
    ]) assert.equal(checkSkinCss(bad, ['images/a.png']).ok, false, bad);
});

test('a skin compiles to guard, tokens, layout, hides, then its own css, in that order', () => {
    const c = compilePack({
        manifest: manifest({
            tokens: { ink: '#ffffff' },
            hide: ['topic'],
            layout: { desktop: { areas: ['titlebar titlebar', 'controls timeline'] } },
        }),
        css: '.rail { color: red }',
        icons: { mic: '<svg viewBox="0 0 24 24"><path d="M1 1"/></svg>' },
        files: [],
    });
    assert.ok(c.ok, c.problems?.join('; '));
    const order = ['@layer weave-guard', '--ink: #ffffff', 'grid-template-areas', '[data-part="topic"]', '.rail { color: red }']
        .map((s) => c.css.indexOf(s));
    assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), JSON.stringify(order));
    assert.ok(c.icons.mic);
});

test('a skin made for the phone is not applied on the desktop', () => {
    const c = compilePack({ manifest: manifest({ targets: ['phone'] }), files: [] });
    assert.equal(c.ok, false);
});

test('the default layout adds nothing, and a left-out region is hidden', () => {
    assert.equal(layoutCss('default'), '');
    const css = layoutCss({ areas: ['titlebar titlebar', 'controls timeline'] });
    assert.match(css, /\.rail \{ display: none !important; \}/);
    assert.match(css, /\.timeline, \.bubbles-layer \{ grid-area: timeline !important;/);
    assert.doesNotMatch(css, /skin-widget-slot \{ display: grid/);
});

test('the guard keeps protected parts visible and clickable and lives in its own layer', () => {
    const g = guardCss();
    assert.match(g, /^@layer weave-guard \{/);
    for (const p of PROTECTED_PARTS) assert.match(g, new RegExp(`data-part="${p}"`));
    assert.match(g, /pointer-events: auto !important/);
});

// ── packs ───────────────────────────────────────────────────────────────────

test('a pack opens into manifest, css, icons, scripts and assets', () => {
    const p = openPack(zip({
        'skin.json': JSON.stringify(manifest()),
        'skin.css': '.rail{}',
        'icons/mic.svg': '<svg/>',
        'scripts/a.js': '1',
        'images/a.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
    }));
    assert.equal(p.manifest.id, 'midnight-amp');
    assert.equal(p.css, '.rail{}');
    assert.ok(p.icons.mic);
    assert.equal(p.scripts['scripts/a.js'], '1');
    assert.equal(p.assets['images/a.png'].type, 'image/png');
});

test('a pack without skin.json, or that is not a zip, is refused', () => {
    assert.throws(() => openPack(zip({ 'skin.css': '' })), PackError);
    assert.throws(() => openPack(new Uint8Array([1, 2, 3])), PackError);
});

// ── canvases and the window ─────────────────────────────────────────────────

test('canvas hues follow the skin and go back to the defaults', () => {
    setCanvasTheme({ warpHue: 120, lightness: 30 });
    assert.equal(canvasTheme.warpHue, 120);
    assert.equal(shade(80), 100);
    resetCanvasTheme();
    assert.equal(canvasTheme.warpHue, 37);
    assert.equal(shade(50), 50);
});

test('window colours come from the skin and are checked again before the system sees them', () => {
    assert.deepEqual(chromeOf({ scheme: 'light', tokens: { 'bg-void': '#ffffff' } }), { scheme: 'light', background: '#ffffff', symbols: '#4b4766' });
    assert.deepEqual(cleanChrome({ scheme: 'evil', background: 'red; x', symbols: '#ABCDEF' }), { scheme: 'dark', background: '#08070f', symbols: '#abcdef' });
    assert.deepEqual(cleanChrome(null).scheme, 'dark');
});

// ── settings ────────────────────────────────────────────────────────────────

const view = (over = {}) => ({
    available: true,
    origin: 'https://a.example',
    choice: { mode: 'server-default' },
    scriptsAllowed: true,
    safeMode: false,
    state: {
        loading: false, error: null, busy: null, trying: null,
        defaultId: 'amp',
        list: [{ id: 'amp', name: 'Amp', rev: 'r2', bytes: 2048, swatch: ['#000000', '#111111', '#222222', '#333333', 'url(x)'], hasScripts: true }],
        installed: [{ origin: 'https://a.example', id: 'amp', rev: 'r1', name: 'Amp' }],
        admin: { busy: false, error: null, notice: null, warnings: [] },
    },
    ...over,
});

test('Appearance lists the server default, the built-in look, downloads and what is offered', () => {
    const html = themesSection(view());
    assert.match(html, /Server default/);
    assert.match(html, /Weave \(built in\)/);
    assert.match(html, /Update available/);
    assert.match(html, /data-theme-apply="https:\/\/a.example\|amp"/);
    assert.match(html, /Runs scripts/);
    assert.doesNotMatch(html, /url\(x\)/, 'a swatch that is not a colour is not drawn');
    assert.match(html, /data-theme-scripts checked/);
});

test('a theme removed from the list is never offered for download again', () => {
    const v = view();
    v.state.list = [];
    assert.doesNotMatch(themesSection(v), /data-theme-download/);
});

test('the admin panel offers upload, default, try and an armed remove', () => {
    const html = adminThemesPanel(view(), { armedKey: 'theme-remove:amp' });
    assert.match(html, /data-theme-upload/);
    assert.match(html, /data-theme-default=""/);
    assert.match(html, /data-theme-try="amp"/);
    assert.match(html, /Remove for everyone\?/);
    assert.match(adminThemesPanel(view({ available: false })), /themes module/);
});

test('a skin may ask for the snow globe and the snowball, and only for what there is', () => {
    const ok = validateManifest(manifest({ canvas: { scene: 'snow-globe' }, effects: ['snowball', 'snowball'] }));
    assert.equal(ok.ok, true);
    assert.equal(ok.manifest.canvas.scene, 'snow-globe');
    assert.deepEqual(ok.manifest.effects, ['snowball']);

    assert.match(validateManifest(manifest({ canvas: { scene: 'aquarium' } })).errors.join(), /canvas\.scene/);
    assert.match(validateManifest(manifest({ effects: 'snowball' })).errors.join(), /effects/);
    const newer = validateManifest(manifest({ effects: ['confetti'] }));
    assert.equal(newer.ok, true, 'a pack for a newer Weave still has its colours');
    assert.match(newer.warnings.join(), /confetti/);
    assert.deepEqual(validateManifest(manifest()).manifest.effects, []);
});

test('the compiled skin carries the scene and the effects, and the built-in look has neither', () => {
    const c = compilePack({ manifest: manifest({ canvas: { scene: 'snow-globe' }, effects: ['snowball'] }) });
    assert.equal(c.canvas.scene, 'snow-globe');
    assert.deepEqual(c.effects, ['snowball']);
    setCanvasTheme(c.canvas);
    assert.equal(canvasTheme.scene, 'snow-globe');
    resetCanvasTheme();
    assert.equal(canvasTheme.scene, 'strands');
});
