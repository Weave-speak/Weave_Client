// The Themes part of Appearance, and the administrators' Themes panel. Pure views of the
// theme controller's state (theme/index.js); the settings controller wires the buttons.
//
// What a person sees, in order: the server's default (which follows whatever the admins
// pick), Weave's own look (always there, never downloadable, never deletable), then every
// pack on this device, then what this server offers that is not downloaded yet. Nothing is
// downloaded until somebody asks — or until it is the server default and nobody has
// picked anything else — so opening this screen costs one small list request at most.

import { esc } from '../ui/dom.js';

const fmtBytes = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

// The swatch is the one piece of a pack drawn into this page's own markup, so it is checked
// again here even though the server only stores colours it has already checked.
const COLOUR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/a-z]{1,60}\))$/i;
const swatch = (colours = []) => `
    <span class="theme-swatch" aria-hidden="true">${(Array.isArray(colours) ? colours : []).slice(0, 5)
        .map((c) => `<span style="background:${COLOUR.test(String(c)) ? esc(c) : 'transparent'}"></span>`).join('')}</span>`;

const BUILTIN_SWATCH = ['#0d0c14', '#1a1730', '#8b5cf6', '#eceaf5', '#a78bfa'];

const badge = (text, kind = '') => `<span class="badge ${kind}">${esc(text)}</span>`;

function row({ key, name, sub, colours, badges = [], actions = '', current = false }) {
    return `
    <div class="theme-row${current ? ' is-current' : ''}" data-theme-row="${esc(key)}">
      ${swatch(colours)}
      <span class="theme-names">
        <span class="theme-name">${esc(name)}</span>
        ${sub ? `<span class="theme-sub">${esc(sub)}</span>` : ''}
      </span>
      <span class="theme-badges">${current ? badge('In use', 'default') : ''}${badges.join('')}</span>
      <span class="adm-actions">${actions}</span>
    </div>`;
}

const btn = (attrs, label, { primary = false, disabled = false } = {}) =>
    `<button type="button" class="btn small${primary ? ' primary' : ''}" ${attrs} ${disabled ? 'disabled' : ''}>${esc(label)}</button>`;

/**
 * @param t  the controller's view: { available, origin, choice, scriptsAllowed, safeMode, state }
 * @param armedKey  a Delete button waiting for its second click
 */
export function themesSection(t, { armedKey = null } = {}) {
    if (!t) return '';
    const { state, choice, origin } = t;
    const byId = new Map(state.list.map((e) => [e.id, e]));
    const isPack = (o, id) => choice.mode === 'pack' && choice.origin === o && choice.id === id;
    const defaultEntry = state.defaultId ? byId.get(state.defaultId) : null;
    const rows = [];

    rows.push(row({
        key: 'server-default',
        name: 'Server default',
        sub: defaultEntry ? `Currently ${defaultEntry.name}. Follows whatever this server's admins choose.`
            : "Currently Weave's own look. Follows whatever this server's admins choose.",
        colours: defaultEntry?.swatch ?? BUILTIN_SWATCH,
        current: choice.mode === 'server-default',
        actions: choice.mode === 'server-default' ? '' : btn('data-theme-choose="server-default"', 'Use'),
    }));
    rows.push(row({
        key: 'builtin',
        name: 'Weave (built in)',
        sub: 'Always here. Hold Shift while Weave starts to use it for one session.',
        colours: BUILTIN_SWATCH,
        current: choice.mode === 'builtin',
        actions: choice.mode === 'builtin' ? '' : btn('data-theme-choose="builtin"', 'Use'),
    }));

    // Downloaded: from this server first, then from any other server this device has used.
    const installed = [...state.installed].sort((a, b) => (a.origin === origin ? 0 : 1) - (b.origin === origin ? 0 : 1)
        || String(a.name).localeCompare(String(b.name)));
    for (const rec of installed) {
        const here = rec.origin === origin;
        const listed = here ? byId.get(rec.id) : null;
        const stale = listed && listed.rev !== rec.rev;
        const key = `${rec.origin}|${rec.id}`;
        const armed = armedKey === `theme-delete:${key}`;
        rows.push(row({
            key,
            name: rec.name,
            sub: here ? 'Downloaded' : `Downloaded from ${rec.serverName || rec.origin}`,
            colours: listed?.swatch ?? BUILTIN_SWATCH,
            current: isPack(rec.origin, rec.id),
            badges: [stale ? badge('Update available') : '', listed?.hasScripts ? badge('Runs scripts') : ''],
            actions: [
                stale ? btn(`data-theme-download="${esc(rec.id)}"`, state.busy === rec.id ? 'Updating…' : 'Update', { disabled: Boolean(state.busy) }) : '',
                isPack(rec.origin, rec.id) ? '' : btn(`data-theme-apply="${esc(key)}"`, 'Apply', { primary: true }),
                `<button type="button" class="btn small danger-btn ${armed ? 'armed' : ''}" data-theme-delete="${esc(key)}" ${armed ? 'data-armed' : ''}>${armed ? 'Delete from this device?' : 'Delete'}</button>`,
            ].join(''),
        }));
    }

    const have = new Set(installed.filter((r) => r.origin === origin).map((r) => r.id));
    const offered = state.list.filter((e) => !have.has(e.id));

    return `
    <h3 class="panel-section">Theme</h3>
    <p class="setting-hint">One choice for the whole app, on this device. Themes are downloaded from the server you are on and kept until you delete them.</p>
    ${t.safeMode ? `<div class="form-message ok show">Safe mode: Weave's own look is showing for this session. Pick a theme to leave safe mode.</div>` : ''}
    <div class="theme-list" role="list" aria-label="Themes">${rows.join('')}</div>

    ${t.available ? `
    <h3 class="panel-section">On this server</h3>
    ${state.error ? `<div class="form-message error show">${esc(state.error)}</div>` : ''}
    ${state.loading ? '<p class="panel-lead">Loading themes…</p>' : offered.length ? `
    <div class="theme-list" role="list" aria-label="Themes on this server">
      ${offered.map((e) => row({
        key: `offer|${e.id}`,
        name: e.name,
        sub: [e.author ? `by ${e.author}` : '', fmtBytes(e.bytes)].filter(Boolean).join(' · '),
        colours: e.swatch,
        badges: [e.id === state.defaultId ? badge('Server default') : '', e.hasScripts ? badge('Runs scripts') : '',
            e.scheme === 'light' ? badge('Light') : ''],
        actions: btn(`data-theme-download="${esc(e.id)}"`, state.busy === e.id ? 'Downloading…' : 'Download', { disabled: Boolean(state.busy) }),
    })).join('')}
    </div>` : '<p class="setting-hint">Everything this server offers is already on this device.</p>'}` : `
    <p class="setting-hint">This server does not offer themes.</p>`}

    <div class="setting">
      <label class="setting-text" for="themeScripts">
        <span class="setting-label">Run skin scripts</span>
        <span class="setting-hint">Some skins animate small widgets with their own scripts. They run sealed off: no network, no access to your messages or account, only who is speaking and how loudly.</span>
      </label>
      <input class="switch" type="checkbox" id="themeScripts" data-theme-scripts ${t.scriptsAllowed ? 'checked' : ''}>
    </div>`;
}

/** The administrators' panel: upload, remove, and pick the server default. */
export function adminThemesPanel(t, { armedKey = null } = {}) {
    if (!t) return '<h2 class="panel-title">Themes</h2><p class="panel-lead">Loading…</p>';
    if (!t.available) {
        return `
    <h2 class="panel-title">Themes</h2>
    <p class="panel-lead">This server does not have the themes module switched on. Turn it on under Server settings, then come back here.</p>`;
    }
    const { state } = t;
    const a = state.admin;
    const builtinDefault = !state.defaultId;
    return `
    <h2 class="panel-title">Themes</h2>
    <p class="panel-lead">Skins everybody on this server can download. Removing one removes it for everyone, and anybody using it goes back to the default.</p>
    ${a.error ? `<div class="form-message error show">${esc(a.error)}</div>` : ''}
    ${a.notice ? `<div class="form-message ok show">${esc(a.notice)}</div>` : ''}
    ${a.warnings?.length ? `<ul class="theme-warnings">${a.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}

    <div class="adm-create">
      <input type="file" accept=".weaveskin,.zip,application/zip" hidden data-theme-file>
      <button type="button" class="btn primary" data-theme-upload ${a.busy ? 'disabled' : ''}>${a.busy ? 'Checking the pack…' : 'Add a theme'}</button>
      <span class="setting-hint">A .weaveskin file, up to 5&nbsp;MB. Uploading a pack with an id that is already here replaces it.</span>
    </div>

    <div class="theme-list" role="list" aria-label="Themes on this server">
      ${row({
        key: 'admin-builtin',
        name: 'Weave (built in)',
        sub: 'Cannot be removed.',
        colours: BUILTIN_SWATCH,
        badges: [builtinDefault ? badge('Server default', 'default') : ''],
        actions: builtinDefault ? '' : btn('data-theme-default=""', 'Make default'),
    })}
      ${state.loading ? '<p class="panel-lead">Loading themes…</p>' : state.list.map((e) => {
        const armed = armedKey === `theme-remove:${e.id}`;
        const isDefault = e.id === state.defaultId;
        return `${row({
            key: `admin|${e.id}`,
            name: e.name,
            sub: [e.id, e.author ? `by ${e.author}` : '', fmtBytes(e.bytes)].filter(Boolean).join(' · '),
            colours: e.swatch,
            badges: [isDefault ? badge('Server default', 'default') : '', e.hasScripts ? badge('Runs scripts') : '',
                e.warnings?.length ? badge(`${e.warnings.length} warning${e.warnings.length === 1 ? '' : 's'}`) : ''],
            actions: [
                btn(`data-theme-try="${esc(e.id)}"`, 'Try on this device'),
                isDefault ? '' : btn(`data-theme-default="${esc(e.id)}"`, 'Make default'),
                `<button type="button" class="btn small danger-btn ${armed ? 'armed' : ''}" data-theme-remove="${esc(e.id)}" ${armed ? 'data-armed' : ''}>${armed ? 'Remove for everyone?' : 'Remove'}</button>`,
            ].join(''),
        })}${e.warnings?.length ? `<ul class="theme-warnings">${e.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`;
    }).join('')}
    </div>
    ${state.trying ? `<div class="adm-create"><span class="setting-hint">Trying "${esc(state.trying)}" on this device only.</span>${btn('data-theme-end-try', 'Stop trying')}</div>` : ''}
    <p class="setting-hint">How to make a skin: see docs/skinning.md on the server.</p>`;
}
