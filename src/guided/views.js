// The guided phone app's screens, as markup. Pure: no DOM, no network, no streams.
//
// Same rule as src/room/views — a view is a function of state and returns a string — so
// the whole app can be asserted on in node with no browser. The controller (main.js) owns
// everything with a side effect: it fills pictures in by data-* hook after a paint, and it
// hands video elements their streams, which a string cannot carry.
//
// The look is an enchanted map: aged parchment, iron-gall ink, a hand-lettered heading,
// footprints that wander. Every piece of it is drawn here in CSS and inline SVG. Nothing
// is taken from any film, book or official art, and the fonts are the phone's own.

import { esc } from '../ui/dom.js';
import { extractUrls, parseProviderUrl } from '../room/embeds.js';
import { OPEN_PHRASE, CLOSE_PHRASE } from './phrase.js';

/* ── pieces ─────────────────────────────────────────────────────────────────── */

/** One pair of footprints, as an SVG fragment; a trail is several, offset and staggered. */
const FOOT = '<path d="M6 1c2.6 0 4 2.6 3.6 6.4C9.2 11 8 13 6 13S2.6 11 2.4 7.4C2 3.6 3.4 1 6 1z"/>'
    + '<path d="M6 14.5c1.6 0 2.4 1.1 2.4 2.5S7.4 19.5 6 19.5 3.6 18.4 3.6 17s.8-2.5 2.4-2.5z"/>';

/** A trail of footprints crossing the page, each step fading in after the last. */
export function trailView(steps = 9, { className = '' } = {}) {
    let prints = '';
    for (let i = 0; i < steps; i += 1) {
        const x = 18 + i * 34;
        const y = 40 + (i % 2 ? 0 : 18) + Math.round(Math.sin(i / 1.7) * 14);
        const flip = i % 2 ? ' scale(-1 1) translate(-12 0)' : '';
        prints += `<g class="step" style="--i:${i}" transform="translate(${x} ${y}) rotate(${78 + Math.round(Math.cos(i) * 8)})${flip}">${FOOT}</g>`;
    }
    return `<svg class="trail ${esc(className)}" viewBox="0 0 330 110" aria-hidden="true">${prints}</svg>`;
}

/** A circular wax seal with initials pressed into it. */
export function sealView(initial = '', { size = 'md' } = {}) {
    return `<span class="seal seal-${esc(size)}" aria-hidden="true"><span>${esc(String(initial).slice(0, 1).toUpperCase())}</span></span>`;
}

/** Someone's picture, or their seal while it loads or if they have none. */
export function avatarView(person, { size = 'md' } = {}) {
    if (!person) return sealView('?', { size });
    const initial = (person.displayName || person.username || '?')[0];
    return person.avatar
        ? `<span class="avatar avatar-${esc(size)}" data-avatar="${esc(person.avatar)}">${sealView(initial, { size })}</span>`
        : sealView(initial, { size });
}

const ICONS = {
    call: '<path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.6a1 1 0 0 1-.25 1z"/>',
    video: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h10A1.5 1.5 0 0 1 16 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 3 17.5zM17 10l4-2.5v9L17 14z"/>',
    send: '<path d="M3 20.5 21 12 3 3.5 3 10l12 2-12 2z"/>',
    picture: '<path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 12h14l-4.5-6-3.5 4.5-2.5-3z"/><circle cx="8.5" cy="9" r="1.6"/>',
    mic: '<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11z"/>',
    micOff: '<path d="M19 11h-2a5 5 0 0 1-.4 2l1.5 1.5A7 7 0 0 0 19 11zM15 11V5a3 3 0 0 0-5.9-.8L15 10.1zM4.3 3 3 4.3l6 6V11a3 3 0 0 0 4.4 2.6l1.6 1.6A5 5 0 0 1 7 11H5a7 7 0 0 0 6 6.9V21h2v-3.1a6.9 6.9 0 0 0 3.2-1.3L19.7 21 21 19.7z"/>',
    camOff: '<path d="M3.3 2 2 3.3 4.7 6H4.5A1.5 1.5 0 0 0 3 7.5v9A1.5 1.5 0 0 0 4.5 18h10a1.5 1.5 0 0 0 1-.4l3.2 3.2 1.3-1.3zM21 7.5l-4 2.5V7.5A1.5 1.5 0 0 0 15.5 6H9.8L21 17.2z"/>',
    flip: '<path d="M20 7h-3.2L15 5H9L7.2 7H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1zm-8 10a4 4 0 0 1-3.9-3H6.5L9 11.5l2.5 2.5H10a2 2 0 0 0 3.7 1zm3.5-2.5L13 12h1.5a2 2 0 0 0-3.7-1L9.4 9.6A4 4 0 0 1 15.9 12h1.6z"/>',
    hangup: '<path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1a1 1 0 0 1-.56.9 11.5 11.5 0 0 0-2.66 1.85 1 1 0 0 1-1.41 0L.29 13.08a1 1 0 0 1 0-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67a1 1 0 0 1 0 1.41l-2.48 2.49a1 1 0 0 1-1.41 0 11.3 11.3 0 0 0-2.67-1.85 1 1 0 0 1-.56-.9v-3.1A14.9 14.9 0 0 0 12 9z"/>',
    speaker: '<path d="M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.47 4.47 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06A9 9 0 0 0 14 3.23z"/>',
    lock: '<path d="M17 9h-1V7a4 4 0 0 0-8 0v2H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2zm-7-2a2 2 0 0 1 4 0v2h-4z"/>',
    full: '<path d="M4 4h6v2H6v4H4zm10 0h6v6h-2V6h-4zM4 14h2v4h4v2H4zm14 0h2v6h-6v-2h4z"/>',
};

export const icon = (name, label = '') =>
    `<svg class="icon" viewBox="0 0 24 24" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}>${ICONS[name] ?? ''}</svg>`;

/** Text with its links made clickable. Escaped first, so nothing in a message is markup. */
export function linkify(text) {
    const source = String(text ?? '');
    const urls = extractUrls(source);
    if (!urls.length) return esc(source);
    let out = '';
    let rest = source;
    for (const url of urls) {
        const at = rest.indexOf(url);
        if (at < 0) continue;
        out += esc(rest.slice(0, at));
        out += `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>`;
        rest = rest.slice(at + url.length);
    }
    return out + esc(rest);
}

/* ── screens ────────────────────────────────────────────────────────────────── */

/**
 * Opened in Safari from the setup link: how to put the app on the Home Screen.
 *
 * Signing in here would be wasted — a Home Screen app on iOS keeps its own storage, apart
 * from Safari's — so this page only checks the link is good and explains the two taps.
 * The code is shown too, for the one case where the installed app comes up without it.
 */
export function installView({ state = 'checking', guardian = null, code = '', isIOS = true, canContinue = false } = {}) {
    if (state === 'bad') {
        return `<main class="page parchment install">
          <h1 class="hand">This map has faded</h1>
          <p>The link has been used or has expired. Ask for a new one.</p>
        </main>`;
    }
    if (state === 'checking') {
        return `<main class="page parchment install"><p class="ink-fade">Reading the map…</p></main>`;
    }
    const who = guardian ? esc(guardian) : 'your guardian';
    return `<main class="page parchment install">
      ${trailView(7, { className: 'trail-top' })}
      <h1 class="hand">A map, just for you</h1>
      <p>It leads to one place only: ${who}.</p>
      ${isIOS ? `<ol class="steps">
        <li>Tap <span class="share-glyph" aria-label="Share">⬆︎</span> <b>Share</b> at the bottom of Safari.</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
        <li>Open the new icon on your Home Screen.</li>
      </ol>` : `<p>Add this page to your home screen, or continue right here.</p>`}
      <p class="small">If it asks for a code: <b class="code">${esc(code)}</b></p>
      ${canContinue ? '<button type="button" class="btn" data-continue>Open it here instead</button>' : ''}
    </main>`;
}

/** The installed app came up with no account and no code in its address: ask for the code. */
export function codeView({ error = '', busy = false } = {}) {
    return `<main class="page parchment install">
      <h1 class="hand">Which map is yours?</h1>
      <p>Type the code from the page where you added this app.</p>
      <form data-code-form class="code-form">
        <input name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false"
               placeholder="ABCDE-FGHJK" maxlength="14" required>
        <button type="submit" class="btn" ${busy ? 'disabled' : ''}>${busy ? 'Opening…' : 'Open'}</button>
      </form>
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
    </main>`;
}

/**
 * The closed map. Saying or writing the phrase opens it.
 *
 * `canListen` is whether this browser has speech recognition at all; iOS's keyboard
 * dictation works in the field either way, which is why the hint mentions it.
 */
export function lockView({ listening = false, canListen = false, heard = '', wrong = false, opening = false } = {}) {
    return `<main class="page parchment lock ${opening ? 'opening' : ''}">
      ${trailView(9, { className: 'trail-lock' })}
      <div class="lock-blank" aria-hidden="true"></div>
      <form data-phrase-form class="phrase-form ${wrong ? 'wrong' : ''}">
        <label for="phrase" class="hand">Speak, and the map will answer</label>
        <textarea id="phrase" name="phrase" rows="2" autocomplete="off" autocapitalize="sentences"
                  placeholder="…">${esc(heard)}</textarea>
        <div class="phrase-actions">
          ${canListen ? `<button type="button" class="btn ghost ${listening ? 'live' : ''}" data-listen>
            ${icon('mic')} ${listening ? 'Listening…' : 'Say it'}</button>` : ''}
          <button type="submit" class="btn">Open</button>
        </div>
        ${wrong ? '<p class="wrong-note">The parchment stays blank.</p>' : ''}
      </form>
    </main>`;
}

/** One message, as a bubble. `mine` decides which side it sits on. */
export function messageView(message, { mine = false } = {}) {
    const time = new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const embed = (() => {
        for (const url of extractUrls(message.body)) {
            const parsed = parseProviderUrl(url);
            if (parsed) return { ...parsed, url };
        }
        return null;
    })();
    const firstUrl = extractUrls(message.body)[0];
    const picture = message.attachment
        ? `<button type="button" class="pic" data-open-pic="${esc(message.attachment.id)}" aria-label="Open picture">
             <img data-upload="${esc(message.attachment.id)}" alt="${esc(message.attachment.name)}">
           </button>`
        : '';
    const embedded = embed
        ? `<div class="embed embed-${esc(embed.provider)}"><iframe src="${esc(embed.embedUrl)}" loading="lazy"
             allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen
             referrerpolicy="strict-origin-when-cross-origin" title="${esc(embed.label)}"></iframe></div>`
        : firstUrl ? `<a class="preview" data-preview="${esc(firstUrl)}" href="${esc(firstUrl)}" target="_blank" rel="noopener noreferrer" hidden></a>` : '';
    return `<li class="msg ${mine ? 'mine' : 'theirs'} ${message.pending ? 'pending' : ''} ${message.failed ? 'failed' : ''}" data-msg="${esc(message.id)}">
      <div class="bubble">
        ${picture}
        ${message.body ? `<p>${linkify(message.body)}</p>` : ''}
        ${embedded}
        <span class="time">${message.failed ? 'Not sent · tap to retry' : esc(time)}</span>
      </div>
    </li>`;
}

/** A link preview card, once the server has fetched one. */
export function previewView(data) {
    return `${data.image ? `<img src="${esc(data.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <span class="preview-text"><b>${esc(data.title || data.site)}</b>${data.description ? `<span>${esc(data.description)}</span>` : ''}
      <small>${esc(data.site)}</small></span>`;
}

/** A day heading between messages, so a long thread reads like a diary. */
export function dayLabel(ms, now = Date.now()) {
    const day = (t) => new Date(t).toDateString();
    if (day(ms) === day(now)) return 'Today';
    if (day(ms) === day(now - 86_400_000)) return 'Yesterday';
    return new Date(ms).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
}

/** The thread's markup, with day headings where the day changes. */
export function threadView(messages, meId, now = Date.now()) {
    let out = '';
    let lastDay = null;
    for (const m of messages) {
        const d = new Date(m.createdAt).toDateString();
        if (d !== lastDay) {
            out += `<li class="day"><span>${esc(dayLabel(m.createdAt, now))}</span></li>`;
            lastDay = d;
        }
        out += messageView(m, { mine: m.authorId === meId });
    }
    return out;
}

/**
 * The open map: one conversation.
 *
 * `notify` is the push state — 'ask' shows the button that must be TAPPED on iOS before
 * the permission prompt is allowed to appear; 'denied' says how to undo it in Settings.
 */
export function chatView({
    guardian, online = false, messages = [], meId = null, typing = false,
    notify = 'on', hasOlder = false, linkState = 'live', now = Date.now(),
}) {
    const name = esc(guardian?.displayName ?? '…');
    return `<main class="page parchment chat ink-in">
      <header class="chat-head">
        ${avatarView(guardian, { size: 'md' })}
        <div class="who">
          <span class="hand name">${name}</span>
          <span class="presence ${online ? 'on' : ''}">${typing ? 'writing…' : online ? 'here now' : 'not here right now'}</span>
        </div>
        <button type="button" class="round" data-call="audio" aria-label="Call ${name}">${icon('call')}</button>
        <button type="button" class="round" data-call="video" aria-label="Video call ${name}">${icon('video')}</button>
        <button type="button" class="round quiet" data-lock aria-label="Close the map">${icon('lock')}</button>
      </header>
      ${linkState !== 'live' ? `<div class="banner">${linkState === 'failed' ? 'The map has lost its way. Reopen the app.' : 'Finding the way back…'}</div>` : ''}
      ${notify === 'ask' ? `<div class="banner notify">So the map can tap you on the shoulder when ${name} writes or calls:
          <button type="button" class="btn small" data-notify>Turn on notifications</button></div>` : ''}
      ${notify === 'denied' ? `<div class="banner">Notifications are off. Turn them on in Settings › Notifications.</div>` : ''}
      ${notify === 'install' ? `<div class="banner">Add this app to your Home Screen so it can ring when ${name} calls.</div>` : ''}
      <ol class="thread" data-thread>
        ${hasOlder ? '<li class="older"><button type="button" class="btn ghost small" data-older>Earlier</button></li>' : ''}
        ${messages.length ? threadView(messages, meId, now) : `<li class="empty hand">Write something. ${name} will see it.</li>`}
      </ol>
      <form class="composer" data-composer>
        <button type="button" class="round quiet" data-pick aria-label="Send a picture">${icon('picture')}</button>
        <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-file hidden>
        <textarea name="body" rows="1" placeholder="Write on the map…" enterkeyhint="send" maxlength="2000"></textarea>
        <button type="submit" class="round send" aria-label="Send">${icon('send')}</button>
      </form>
      <p class="mischief small">“${esc(CLOSE_PHRASE)}” closes the map.</p>
    </main>`;
}

/**
 * The call, laid over the map.
 *
 * `phase`: 'incoming' (ringing her), 'outgoing' (ringing him), 'connecting', 'live'.
 * Video tiles are empty containers with data-video hooks; main.js puts the streams in.
 */
export function callView({ phase, guardian, video = false, micOn = true, camOn = false, remote = {}, seconds = 0 }) {
    const name = esc(guardian?.displayName ?? '…');
    const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    if (phase === 'incoming') {
        return `<section class="call incoming parchment">
          ${trailView(6, { className: 'trail-call' })}
          ${avatarView(guardian, { size: 'lg' })}
          <h2 class="hand">${name}</h2>
          <p>${video ? 'wants to see you' : 'is calling'}</p>
          <div class="call-actions">
            <button type="button" class="round big decline" data-decline aria-label="Decline">${icon('hangup')}</button>
            <button type="button" class="round big accept" data-accept="audio" aria-label="Answer">${icon('call')}</button>
            <button type="button" class="round big accept" data-accept="video" aria-label="Answer with video">${icon('video')}</button>
          </div>
        </section>`;
    }
    const watching = remote.screen || remote.webcam;
    return `<section class="call ${phase} ${watching ? 'has-video' : ''}">
      <div class="stage">
        <div class="tile main" data-video="${remote.screen ? 'screen' : 'webcam'}" ${watching ? '' : 'hidden'}>
          <button type="button" class="round quiet full" data-full aria-label="Full screen">${icon('full')}</button>
        </div>
        ${remote.screen && remote.webcam ? '<div class="tile pip" data-video="webcam"></div>' : ''}
        ${watching ? '' : `<div class="who-big">${avatarView(guardian, { size: 'lg' })}<h2 class="hand">${name}</h2></div>`}
        <div class="tile self" data-video="self" ${camOn ? '' : 'hidden'}></div>
      </div>
      <p class="call-status">${phase === 'outgoing' ? `Calling ${name}…` : phase === 'connecting' ? 'Connecting…' : clock}</p>
      <div class="call-actions">
        <button type="button" class="round ${micOn ? '' : 'off'}" data-mic aria-label="${micOn ? 'Mute' : 'Unmute'}">${icon(micOn ? 'mic' : 'micOff')}</button>
        <button type="button" class="round ${camOn ? '' : 'off'}" data-cam aria-label="${camOn ? 'Camera off' : 'Camera on'}">${icon(camOn ? 'video' : 'camOff')}</button>
        ${camOn ? `<button type="button" class="round" data-flip aria-label="Switch camera">${icon('flip')}</button>` : ''}
        <button type="button" class="round big decline" data-hangup aria-label="Hang up">${icon('hangup')}</button>
      </div>
    </section>`;
}

/** The full-size picture viewer. */
export function pictureView() {
    return `<div class="lightbox" data-lightbox><img data-lightbox-img alt=""></div>`;
}

export { OPEN_PHRASE };
