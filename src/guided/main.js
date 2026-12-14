// The guided phone app: one conversation, with one person, behind a passphrase.
//
// Built for a child's iPhone with no App Store: a Home Screen web app served by the Weave
// server at /sis/, signed in once by a setup link, ringing by Web Push. It shows one thread
// because the server tells a guided account about nothing else (Weave_Server core/guided);
// this file only presents that one thread well.
//
// Reused, not rewritten: the socket (net/link.js), all of the call media (media/voice.js),
// the API client, the embed parser and the ring tones. What is new is the shell around
// them, sized for a phone.

import { createApi, ApiError } from '../lib/api.js';
import { safe } from '../ui/dom.js';
import { outgoingMessage } from '../room/compose.js';
import { createLink, LINK } from '../net/link.js';
import { createVoice, SLOTS } from '../media/voice.js';
import { playTone } from '../media/call-tones.js';
import { opens, closes } from './phrase.js';
import { normaliseSetupCode, launchState, shouldLock, UNLOCK_GRACE_MS } from './launch.js';
import {
    installView, codeView, lockView, chatView, callView, messageView, previewView, pictureView,
} from './views.js';
import './guided.css';

/* global __WEAVE_VERSION__ */

const $ = (sel, root = document) => root.querySelector(sel);
const app = document.getElementById('app');

// The server this app belongs to is the one that served it. In development, vite serves
// the app and the server is elsewhere: `?server=https://…` once, and it is remembered.
const devServer = import.meta.env?.DEV
    ? (new URLSearchParams(location.search).get('server') || localStorage.getItem('sis:server'))
    : null;
if (devServer) localStorage.setItem('sis:server', devServer);
const ORIGIN = devServer || location.origin;

const TOKEN_KEY = 'sis:token';
const UNLOCKED_KEY = 'sis:unlocked-at';

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = Boolean(navigator.standalone) || matchMedia('(display-mode: standalone)').matches;

const api = createApi({ origin: ORIGIN, token: localStorage.getItem(TOKEN_KEY) });

/* ── state ──────────────────────────────────────────────────────────────────── */

const s = {
    me: null,
    guardian: null,
    thread: null,
    messages: [],
    older: null,            // { before, beforeId } or null
    roster: new Map(),      // cid -> peer
    typingUntil: 0,
    notify: 'off',
    locked: true,
    linkState: 'live',
    call: null,             // { phase, threadId, callId, video, startedAt, micOn, camOn, remote }
};

/* ── service worker and push ────────────────────────────────────────────────── */

let registration = null;
async function registerWorker() {
    // Not in development: vite serves the worker from /src/guided/, whose scope could not
    // cover the page, and push needs the real origin anyway.
    if (!('serviceWorker' in navigator) || import.meta.env?.DEV) return null;
    try {
        registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
        navigator.serviceWorker.addEventListener('message', (e) => onWorkerMessage(e.data));
    } catch (err) {
        console.warn('service worker did not register', err);
    }
    return registration;
}

function notifyState() {
    if (!('Notification' in window) || !('PushManager' in window) || !registration) {
        // iOS only offers push to a Home Screen app; in a Safari tab the API is simply absent.
        return isIOS && !standalone ? 'install' : 'off';
    }
    if (Notification.permission === 'granted') return 'on';
    if (Notification.permission === 'denied') return 'denied';
    return 'ask';
}

const b64urlToBytes = (b64) => {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

/** Subscribe this device and tell the server. Idempotent: the server replaces, never doubles. */
async function ensurePush() {
    if (notifyState() !== 'on') return;
    try {
        const { publicKey } = await apiGet('/api/push/key');
        let sub = await registration.pushManager.getSubscription();
        if (!sub) {
            sub = await registration.pushManager.subscribe({
                userVisibleOnly: true, applicationServerKey: b64urlToBytes(publicKey),
            });
        }
        await apiSend('PUT', '/api/push/subscription', sub.toJSON());
    } catch (err) {
        console.warn('push subscription failed', err);
    }
}

async function askForNotifications() {
    // Must run inside the tap's own handler: iOS refuses a permission prompt that is not
    // the direct result of a gesture.
    try {
        await Notification.requestPermission();
    } catch { /* treated as a no */ }
    s.notify = notifyState();
    await ensurePush();
    paint();
}

/** Take down every notification while the conversation is on screen: it has been seen. */
async function clearNotifications() {
    if (!registration?.getNotifications || document.hidden || s.locked) return;
    try {
        for (const n of await registration.getNotifications()) {
            if (!String(n.tag).startsWith('call:') || !s.call) n.close();
        }
    } catch { /* not supported */ }
}

function onWorkerMessage(data) {
    if (data?.type === 'open' && data.query) {
        const q = new URLSearchParams(data.query);
        if (q.get('call')) unlock({ quiet: true });
    }
}

/* ── HTTP ───────────────────────────────────────────────────────────────────── */

async function apiRaw(method, path, body) {
    const res = await fetch(ORIGIN + path, {
        method,
        headers: {
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(api.token ? { Authorization: `Bearer ${api.token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        credentials: 'omit',
        cache: 'no-store',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(data?.message ?? `Request failed (${res.status})`, { status: res.status });
    return data;
}
const apiGet = (path) => apiRaw('GET', path);
const apiSend = (method, path, body) => apiRaw(method, path, body);

/** An authenticated picture, as a URL an <img> can show. Cached for the life of the page. */
const blobs = new Map();
function blobUrl(path) {
    if (!blobs.has(path)) {
        blobs.set(path, fetch(ORIGIN + path, { headers: { Authorization: `Bearer ${api.token}` } })
            .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
            .then((b) => URL.createObjectURL(b))
            .catch((err) => { blobs.delete(path); throw err; }));
    }
    return blobs.get(path);
}

/** Fill in every picture and preview the last paint left as a hook. */
function hydrate(root = app) {
    for (const img of root.querySelectorAll('img[data-upload]:not([src])')) {
        blobUrl(`/api/uploads/${encodeURIComponent(img.dataset.upload)}`).then((u) => { img.src = u; }).catch(() => {});
    }
    for (const el of root.querySelectorAll('[data-avatar]:not(.loaded)')) {
        blobUrl(`/api/avatars/${encodeURIComponent(el.dataset.avatar)}`).then((u) => {
            el.classList.add('loaded');
            el.innerHTML = safe`<img src="${u}" alt="">`;
        }).catch(() => {});
    }
    for (const a of root.querySelectorAll('a[data-preview][hidden]:not(.asked)')) {
        a.classList.add('asked');
        apiGet(`/api/link-preview?url=${encodeURIComponent(a.dataset.preview)}`)
            .then((data) => { a.innerHTML = previewView(data); a.hidden = false; })
            .catch(() => {});
    }
}

/* ── setup ──────────────────────────────────────────────────────────────────── */

async function boot() {
    await registerWorker();
    const launch = launchState(location);

    if (!api.token) {
        const code = launch.setupCode;
        if (code && isIOS && !standalone) return showInstall(code);
        if (code) return redeem(code);
        return showCodeEntry();
    }
    return start(launch);
}

async function showInstall(code) {
    app.innerHTML = installView({ state: 'checking' });
    // The Home Screen app starts where this page is when it is added. Moving the code from
    // the fragment into the query keeps it in that address, so the app opens already knowing
    // it. (A fragment survives in Safari, but not every version keeps one in a bookmark.)
    history.replaceState(null, '', `${location.pathname}?setup=${code}`);
    let check;
    try {
        check = await apiSend('POST', '/api/guided/check', { code });
    } catch {
        check = { ok: false };
    }
    app.innerHTML = installView({
        state: check.ok ? 'ready' : 'bad',
        guardian: check.guardian,
        code: `${code.slice(0, 5)}-${code.slice(5)}`,
        isIOS,
        // Escape hatch for a non-iPhone, or for testing: sign in in this very tab.
        canContinue: !isIOS,
    });
    $('[data-continue]')?.addEventListener('click', () => redeem(code));
}

function showCodeEntry(error = '') {
    app.innerHTML = codeView({ error });
    $('[data-code-form]').addEventListener('submit', (e) => {
        e.preventDefault();
        const code = normaliseSetupCode(new FormData(e.target).get('code'));
        if (!code) return showCodeEntry('That does not look like a code. It is ten letters and numbers.');
        redeem(code);
    });
}

async function redeem(code) {
    app.innerHTML = installView({ state: 'checking' });
    try {
        const r = await apiSend('POST', '/api/guided/redeem', { code });
        localStorage.setItem(TOKEN_KEY, r.token);
        api.setToken(r.token);
        // Ask the browser not to clear this app's storage under pressure: losing the token
        // would sign her out with no way back in but a new link.
        navigator.storage?.persist?.().catch(() => {});
        history.replaceState(null, '', location.pathname);
        // A fresh sign-in is the one time the phrase is not asked for: she has just been
        // handed the map, and the first thing to see should be what it leads to.
        sessionStorage.setItem(UNLOCKED_KEY, String(Date.now()));
        return start(launchState(location));
    } catch (err) {
        return showCodeEntry(err.status === 429 ? err.message : 'That map has faded: the link was used or has expired. Ask for a new one.');
    }
}

/* ── the app proper ─────────────────────────────────────────────────────────── */

let link = null;
let voice = null;

async function start(launch) {
    try {
        const me = await apiGet('/api/me');
        s.me = me.user ?? me;
        const g = await apiGet('/api/guided/me');
        s.guardian = g.guardian;
    } catch (err) {
        if (err.status === 401) {
            localStorage.removeItem(TOKEN_KEY);
            api.setToken(null);
            return showCodeEntry('You were signed out. Ask for a new link.');
        }
        app.innerHTML = installView({ state: 'checking' });
        setTimeout(() => start(launch), 4000);
        return;
    }

    s.locked = shouldLock({
        launchedForCall: Boolean(launch.call),
        unlockedAt: Number(sessionStorage.getItem(UNLOCKED_KEY)) || 0,
        now: Date.now(),
    });
    s.notify = notifyState();
    ensurePush();

    const t = await apiSend('POST', '/api/dm/threads', { userId: s.guardian.id });
    s.thread = t.thread;
    await loadHistory();
    connect();
    paint();

    document.addEventListener('visibilitychange', onVisibility);
}

async function loadHistory(older = false) {
    const q = new URLSearchParams({ limit: '50' });
    if (older && s.older) { q.set('before', s.older.before); q.set('beforeId', s.older.beforeId); }
    const page = await apiGet(`/api/dm/threads/${s.thread.id}/messages?${q}`);
    s.messages = older ? [...page.messages, ...s.messages] : page.messages;
    s.older = page.nextBefore ? { before: page.nextBefore, beforeId: page.nextBeforeId } : null;
}

function connect() {
    link = createLink({
        origin: ORIGIN,
        token: api.token,
        // Standing nowhere: a guided account has no room to stand in but a call, and the
        // server enforces that whatever this says.
        autoJoin: false,
        onEvent: onFrame,
        onState: ({ state }) => {
            const next = state === LINK.LIVE || state === LINK.DEGRADED ? 'live'
                : state === LINK.FAILED ? 'failed' : 'retrying';
            if (next !== s.linkState) { s.linkState = next; paintHeader(); }
        },
    });
    voice = createVoice({
        link,
        onVideo: onVideo,
        getChainSettings: () => ({ micGain: 100, noiseGate: false, gateSensitivity: 64 }),
        getVideoConstraints: () => ({ facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }),
        canRestartIce: () => true,
        log: (level, message) => console[level === 'warn' ? 'warn' : 'log']('[voice]', message),
    });
    link.connect();
}

/* ── painting ───────────────────────────────────────────────────────────────── */

const guardianOnline = () => [...s.roster.values()].some((p) => p.userId === s.guardian?.id);

function paint() {
    if (s.locked && !s.call) return paintLock();
    if (s.locked && s.call) return paintCallOnly();
    app.innerHTML = chatView({
        guardian: s.guardian,
        online: guardianOnline(),
        messages: s.messages,
        meId: s.me?.id,
        typing: Date.now() < s.typingUntil,
        notify: s.notify,
        hasOlder: Boolean(s.older),
        linkState: s.linkState,
    }) + (s.call ? '<div data-call-layer></div>' : '');
    wireChat();
    hydrate();
    scrollToEnd();
    if (s.call) paintCall();
    markRead();
    clearNotifications();
}

/** The header alone, so presence and typing do not reflow the thread. */
function paintHeader() {
    if (s.locked || !$('.chat-head')) return;
    const view = document.createElement('div');
    view.innerHTML = chatView({
        guardian: s.guardian, online: guardianOnline(), typing: Date.now() < s.typingUntil,
        notify: s.notify, linkState: s.linkState,
    });
    $('.chat-head .presence').replaceWith(view.querySelector('.presence'));
    // The banners as a set: there can be two (the link and notifications), and swapping
    // them one for one put a second copy of the survivor on screen when the other went.
    const banners = [...view.querySelectorAll('.chat > .banner')];
    const shown = [...app.querySelectorAll('.chat > .banner')];
    if (banners.map((b) => b.outerHTML).join() !== shown.map((b) => b.outerHTML).join()) {
        shown.forEach((b) => b.remove());
        $('.chat-head').after(...banners);
        $('[data-notify]')?.addEventListener('click', askForNotifications);
    }
}

function scrollToEnd() {
    const thread = $('[data-thread]');
    if (thread) thread.scrollTop = thread.scrollHeight;
}

/* ── the lock ───────────────────────────────────────────────────────────────── */

const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
let recogniser = null;
let lockState = { listening: false, heard: '', wrong: false };

function paintLock() {
    app.innerHTML = lockView({ ...lockState, canListen: Boolean(Recognition) });
    const form = $('[data-phrase-form]');
    const field = $('#phrase');
    form.addEventListener('submit', (e) => { e.preventDefault(); tryPhrase(field.value); });
    field.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); tryPhrase(field.value); }
    });
    // Dictated straight into the field by the keyboard's own microphone: try as it lands.
    field.addEventListener('input', () => { if (opens(field.value)) tryPhrase(field.value); });
    $('[data-listen]')?.addEventListener('click', listen);
}

function listen() {
    if (!Recognition) return;
    if (recogniser) { recogniser.stop(); return; }
    recogniser = new Recognition();
    recogniser.lang = 'en-GB';
    recogniser.interimResults = true;
    recogniser.continuous = false;
    lockState = { ...lockState, listening: true, wrong: false };
    paintLock();
    recogniser.onresult = (e) => {
        const said = [...e.results].map((r) => r[0].transcript).join(' ');
        lockState.heard = said;
        const field = $('#phrase');
        if (field) field.value = said;
        if (opens(said)) { recogniser.stop(); tryPhrase(said); }
    };
    recogniser.onend = () => {
        recogniser = null;
        if (!s.locked) return;
        const field = $('#phrase');
        lockState = { ...lockState, listening: false, wrong: Boolean(field?.value) && !opens(field.value) };
        paintLock();
    };
    recogniser.onerror = () => { /* onend follows and repaints */ };
    recogniser.start();
}

function tryPhrase(text) {
    if (opens(text)) return unlock();
    lockState = { listening: false, heard: text, wrong: true };
    paintLock();
}

function unlock({ quiet = false } = {}) {
    sessionStorage.setItem(UNLOCKED_KEY, String(Date.now()));
    lockState = { listening: false, heard: '', wrong: false };
    if (!s.locked) return;
    s.locked = false;
    if (quiet) return paint();
    // The parchment inks in: the lock screen fades, then the conversation draws itself.
    $('.lock')?.classList.add('opening');
    setTimeout(paint, 650);
}

function lock() {
    sessionStorage.removeItem(UNLOCKED_KEY);
    s.locked = true;
    paint();
}

/** In the background long enough, and the map closes itself again. */
let hiddenAt = 0;
function onVisibility() {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (!s.locked && !s.call && hiddenAt && Date.now() - hiddenAt > UNLOCK_GRACE_MS) lock();
    else { markRead(); clearNotifications(); }
}

/* ── the conversation ───────────────────────────────────────────────────────── */

let pendingSeq = 0;

function wireChat() {
    const form = $('[data-composer]');
    const field = form.querySelector('textarea');
    const grow = () => { field.style.height = 'auto'; field.style.height = `${Math.min(field.scrollHeight, 140)}px`; };
    field.addEventListener('input', () => { grow(); sendTyping(); });
    field.addEventListener('keydown', (e) => {
        // Return sends on a hardware keyboard; on a phone the send key does.
        if (e.key === 'Enter' && !e.shiftKey && !isIOS) { e.preventDefault(); form.requestSubmit(); }
    });
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        const body = field.value.trim();
        if (!body) return;
        if (closes(body)) { field.value = ''; return lock(); }
        field.value = '';
        grow();
        send({ body });
        field.focus();
    });
    $('[data-pick]').addEventListener('click', () => $('[data-file]').click());
    $('[data-file]').addEventListener('change', (e) => {
        const [file] = e.target.files;
        e.target.value = '';
        if (file) sendPicture(file);
    });
    $('[data-notify]')?.addEventListener('click', askForNotifications);
    $('[data-lock]').addEventListener('click', lock);
    $('[data-older]')?.addEventListener('click', async () => {
        const thread = $('[data-thread]');
        const fromBottom = thread.scrollHeight - thread.scrollTop;
        await loadHistory(true);
        paint();
        const after = $('[data-thread]');
        after.scrollTop = after.scrollHeight - fromBottom;
    });
    for (const btn of app.querySelectorAll('[data-call]')) {
        btn.addEventListener('click', () => startCall(btn.dataset.call === 'video'));
    }
    $('[data-thread]').addEventListener('click', (e) => {
        const pic = e.target.closest('[data-open-pic]');
        if (pic) return openPicture(pic.querySelector('img')?.src);
        const failed = e.target.closest('.msg.failed');
        if (failed) retry(failed.dataset.msg);
    });
}

let lastTypingSent = 0;
function sendTyping() {
    if (Date.now() - lastTypingSent < 3000) return;
    lastTypingSent = Date.now();
    link?.send('dm:typing', { threadId: s.thread.id });
}

function send({ body = '', attachment = null }) {
    const id = `pending-${++pendingSeq}`;
    const record = { id, authorId: s.me.id, body, attachment, createdAt: Date.now(), pending: true };
    s.messages.push(record);
    appendMessage(record);
    const frame = outgoingMessage({ kind: 'dm', id: s.thread.id }, { body, attachment });
    const sent = frame ? link?.send(frame.type, frame.payload) : false;
    // Not sent, not even queued: say so on the bubble and let a tap retry it.
    if (sent === false && link?.state === LINK.FAILED) markFailed(id);
    // The server's own copy of it comes back as a dm:message; if none has in fifteen
    // seconds, it is not coming.
    setTimeout(() => { if (s.messages.find((m) => m.id === id)?.pending) markFailed(id); }, 15_000);
}

function markFailed(id) {
    const m = s.messages.find((x) => x.id === id);
    if (!m) return;
    m.pending = false;
    m.failed = true;
    replaceMessage(id, m);
}

function retry(id) {
    const i = s.messages.findIndex((m) => m.id === id);
    if (i < 0) return;
    const [m] = s.messages.splice(i, 1);
    app.querySelector(`[data-msg="${CSS.escape(id)}"]`)?.remove();
    send({ body: m.body, attachment: m.attachment });
}

async function preparePicture(file) {
    // A GIF is sent as it is, or it would stop moving. Anything else is redrawn as a JPEG no
    // larger than the screen needs: an iPhone's photo is a HEIC the server will not take,
    // and four times the pixels anyone will look at.
    if (file.type === 'image/gif') return file;
    try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return await new Promise((resolve, reject) => {
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.86);
        });
    } catch {
        return file;
    }
}

async function sendPicture(file) {
    const id = `pending-${++pendingSeq}`;
    const placeholder = { id, authorId: s.me.id, body: '', createdAt: Date.now(), pending: true };
    s.messages.push(placeholder);
    appendMessage(placeholder);
    try {
        const blob = await preparePicture(file);
        const stored = await api.uploadFile(blob);
        s.messages = s.messages.filter((m) => m.id !== id);
        app.querySelector(`[data-msg="${id}"]`)?.remove();
        send({ attachment: { id: stored.id, mime: stored.mime, bytes: stored.bytes, name: file.name || 'picture' } });
    } catch (err) {
        markFailed(id);
        console.warn('picture failed', err);
    }
}

function appendMessage(m) {
    const thread = $('[data-thread]');
    if (!thread || s.locked) return;
    thread.querySelector('.empty')?.remove();
    const holder = document.createElement('ol');
    holder.innerHTML = messageView(m, { mine: m.authorId === s.me.id });
    const node = holder.firstElementChild;
    thread.append(node);
    hydrate(node);
    scrollToEnd();
    node.querySelectorAll('img').forEach((img) => img.addEventListener('load', scrollToEnd, { once: true }));
}

function replaceMessage(id, m) {
    const old = app.querySelector(`[data-msg="${CSS.escape(id)}"]`);
    if (!old) return;
    const holder = document.createElement('ol');
    holder.innerHTML = messageView(m, { mine: m.authorId === s.me.id });
    // Hydrate the node itself: once it has replaced the old one, the holder is empty.
    const node = holder.firstElementChild;
    old.replaceWith(node);
    hydrate(node);
}

function onMessage(record) {
    if (record.threadId !== s.thread?.id) return;
    if (s.messages.some((m) => m.id === record.id)) return;
    if (record.authorId === s.me.id) {
        // Our own, confirmed: it replaces its pending bubble rather than appearing twice.
        const pending = s.messages.find((m) => m.pending && m.body === record.body
            && Boolean(m.attachment) === Boolean(record.attachment));
        if (pending) {
            const pid = pending.id;
            Object.assign(pending, record, { pending: false, failed: false });
            replaceMessage(pid, pending);
            return;
        }
    } else {
        s.typingUntil = 0;
        paintHeader();
    }
    s.messages.push(record);
    appendMessage(record);
    markRead();
}

function markRead() {
    if (s.locked || document.hidden || !link) return;
    const last = [...s.messages].reverse().find((m) => !m.pending && m.authorId !== s.me?.id);
    if (last && last.id !== markRead.sent) {
        markRead.sent = last.id;
        link.send('dm:read', { threadId: s.thread.id, id: last.id, createdAt: last.createdAt });
    }
}

function openPicture(src) {
    if (!src) return;
    const box = document.createElement('div');
    box.innerHTML = pictureView();
    const el = box.firstElementChild;
    el.querySelector('img').src = src;
    el.addEventListener('click', () => el.remove());
    document.body.append(el);
}

/* ── frames ─────────────────────────────────────────────────────────────────── */

function onFrame(msg) {
    // Watch whatever the guardian shows — camera or screen — before voice sees the frame,
    // so it consumes it at once. On the desktop that is a choice per stream; in a one-to-one
    // call on a phone it is the whole point.
    if (msg.type === 'producer_new' && (msg.slot === SLOTS.WEBCAM || msg.slot === SLOTS.SCREEN)) {
        voice.setWatching(msg.cid, msg.slot, true, s.roster.get(msg.cid)?.userId ?? null);
    }
    if (voice?.handle(msg)) {
        if (msg.type === 'producer_closed') { onRemoteGone(msg.slot); }
        if (msg.type === 'peer_left') { s.roster.delete(msg.cid); paintHeader(); }
        return;
    }

    switch (msg.type) {
        case 'joined':
            s.roster = new Map((msg.peers ?? []).map((p) => [p.cid, p]));
            paintHeader();
            // Back from a dropped line, standing in a call: bring the media back with it.
            if (msg.channel) startMedia(msg);
            // A ring that started before this socket existed is re-sent by the server.
            break;
        case 'peer_joined':
            s.roster.set(msg.peer.cid, msg.peer);
            paintHeader();
            break;
        case 'peer_left':
            s.roster.delete(msg.cid);
            paintHeader();
            break;
        case 'moved':
            link.noteChannel(msg.channel?.id ?? null);
            if (s.call) startMedia(msg);
            break;
        case 'left':
            link.noteChannel(null);
            break;
        case 'dm:message':
            onMessage(msg.message);
            break;
        case 'dm:typing':
            if (msg.threadId === s.thread?.id) {
                s.typingUntil = Date.now() + 6000;
                paintHeader();
                setTimeout(paintHeader, 6100);
            }
            break;
        case 'dm:ring':
            onRing(msg);
            break;
        case 'dm:call_live':
            if (s.call && msg.threadId === s.call.threadId) {
                s.call = { ...s.call, phase: 'live', callId: msg.callId, startedAt: s.call.startedAt ?? Date.now() };
                stopTone();
                paintCall();
            }
            break;
        case 'dm:call_ended':
            if (s.call && msg.threadId === s.call.threadId) endCall();
            break;
        case 'error':
            console.warn('[server]', msg.code, msg.message);
            if (s.call?.phase === 'outgoing' && msg.code === 'call_failed') endCall();
            break;
        default:
            break;
    }
}

/* ── calls ──────────────────────────────────────────────────────────────────── */

let tone = null;
let facing = 'user';
let clock = null;
const streams = { self: null, webcam: null, screen: null };

const stopTone = () => { tone?.stop(); tone = null; };

function startCall(video) {
    if (s.call) return;
    s.call = { phase: 'outgoing', threadId: s.thread.id, video, micOn: true, camOn: false, remote: {} };
    link.send('dm:call', { threadId: s.thread.id });
    tone = playTone('ringback');
    paint();
}

function onRing(msg) {
    if (msg.threadId !== s.thread?.id) return;
    if (s.call && s.call.phase !== 'incoming') return;
    s.call = { phase: 'incoming', threadId: msg.threadId, callId: msg.callId, video: false, micOn: true, camOn: false, remote: {} };
    stopTone();
    tone = playTone('ring', { volume: 0.3 });
    paint();
    // The ring stops by itself when it would have stopped on the server.
    const left = Math.max(1000, (msg.expiresAt ?? Date.now() + 45_000) - Date.now());
    setTimeout(() => { if (s.call?.phase === 'incoming' && s.call.callId === msg.callId) endCall(); }, left);
}

function accept(video) {
    if (!s.call) return;
    s.call = { ...s.call, phase: 'connecting', video };
    stopTone();
    link.send('dm:accept', { threadId: s.call.threadId, callId: s.call.callId });
    paintCall();
}

function decline() {
    if (!s.call) return;
    link.send('dm:decline', { threadId: s.call.threadId, ...(s.call.callId ? { callId: s.call.callId } : {}) });
    endCall();
}

function hangup() {
    if (!s.call) return;
    if (s.call.phase === 'outgoing') {
        link.send('dm:decline', { threadId: s.call.threadId, ...(s.call.callId ? { callId: s.call.callId } : {}) });
    }
    link.send('leave');
    endCall();
}

function endCall() {
    stopTone();
    clearInterval(clock);
    clock = null;
    if (s.call && s.call.phase !== 'incoming') link.send('leave');
    voice?.stop();
    streams.self = streams.webcam = streams.screen = null;
    s.call = null;
    paint();
}

async function startMedia(frame) {
    if (!frame.rtpCapabilities) return;
    try {
        if (frame.type === 'joined' && frame.resumed) await voice.onResumed();
        else await voice.onMoved({ rtpCapabilities: frame.rtpCapabilities, mediaReset: true, reconnect: frame.type === 'joined' });
        await voice.start(frame.rtpCapabilities);
        const here = (frame.peers ?? []).filter((p) => p.channelId === frame.channel?.id);
        for (const p of here) {
            s.roster.set(p.cid, p);
            for (const prod of p.producers ?? []) {
                if (prod.slot === SLOTS.WEBCAM || prod.slot === SLOTS.SCREEN) voice.setWatching(p.cid, prod.slot, true, p.userId);
            }
            await voice.consumePeer(p);
        }
        if (!s.call) s.call = { phase: 'live', threadId: s.thread.id, micOn: true, camOn: false, remote: {}, startedAt: Date.now() };
        await voice.enableMic();
        voice.setMuted(!s.call.micOn);
        if (s.call.video && !voice.webcamOn) {
            await voice.enableWebcam();
            s.call.camOn = true;
        }
    } catch (err) {
        console.warn('call media failed', err);
    }
    paintCall();
}

function onVideo({ cid, slot, stream }) {
    if (cid === 'self' || cid === link?.cid) {
        if (slot === SLOTS.WEBCAM) streams.self = stream;
    } else if (slot === SLOTS.WEBCAM || slot === SLOTS.SCREEN) {
        streams[slot] = stream;
    }
    if (s.call) {
        s.call.remote = { webcam: Boolean(streams.webcam), screen: Boolean(streams.screen) };
        paintCall();
    }
}

function onRemoteGone(slot) {
    if (slot === SLOTS.WEBCAM || slot === SLOTS.SCREEN) onVideo({ cid: 'them', slot, stream: null });
}

function paintCallOnly() {
    app.innerHTML = '<div data-call-layer></div>';
    paintCall();
}

function paintCall() {
    let layer = $('[data-call-layer]');
    if (!s.call) { layer?.remove(); return; }
    if (!layer) {
        layer = document.createElement('div');
        layer.dataset.callLayer = '';
        app.append(layer);
    }
    const seconds = s.call.startedAt ? Math.floor((Date.now() - s.call.startedAt) / 1000) : 0;
    // Repainting a playing <video> restarts it, so the call is redrawn only when its shape
    // changes; the clock ticks in place.
    const shape = JSON.stringify([s.call.phase, s.call.micOn, s.call.camOn, s.call.remote, s.call.video]);
    if (layer.dataset.shape !== shape) {
        layer.dataset.shape = shape;
        layer.innerHTML = callView({ ...s.call, guardian: s.guardian, seconds });
        wireCall(layer);
        hydrate(layer);
    }
    attachVideo(layer, 'self', streams.self, true);
    attachVideo(layer, 'webcam', streams.webcam);
    attachVideo(layer, 'screen', streams.screen);
    if (s.call.phase === 'live' && !clock) {
        clock = setInterval(() => {
            const el = $('.call-status');
            if (el && s.call?.startedAt) {
                const sec = Math.floor((Date.now() - s.call.startedAt) / 1000);
                el.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
            }
        }, 1000);
    }
}

function attachVideo(layer, slot, stream, mirror = false) {
    const tile = layer.querySelector(`[data-video="${slot}"]`);
    if (!tile) return;
    let video = tile.querySelector('video');
    if (!stream) { video?.remove(); return; }
    if (!video) {
        video = document.createElement('video');
        video.autoplay = true;
        video.playsInline = true;
        video.muted = true;   // the sound comes through voice's own audio path
        if (mirror && facing === 'user') video.classList.add('mirror');
        tile.prepend(video);
    }
    if (video.srcObject !== stream) {
        video.srcObject = stream;
        video.play().catch(() => {});
    }
}

function wireCall(layer) {
    layer.querySelectorAll('[data-accept]').forEach((b) =>
        b.addEventListener('click', () => accept(b.dataset.accept === 'video')));
    layer.querySelector('[data-decline]')?.addEventListener('click', decline);
    layer.querySelector('[data-hangup]')?.addEventListener('click', hangup);
    layer.querySelector('[data-mic]')?.addEventListener('click', () => {
        s.call.micOn = !s.call.micOn;
        voice.setMuted(!s.call.micOn);
        paintCall();
    });
    layer.querySelector('[data-cam]')?.addEventListener('click', async () => {
        try {
            if (voice.webcamOn) { await voice.disableWebcam(); s.call.camOn = false; streams.self = null; }
            else { await voice.enableWebcam(); s.call.camOn = true; }
        } catch (err) { console.warn('camera', err); }
        paintCall();
    });
    layer.querySelector('[data-flip]')?.addEventListener('click', async () => {
        facing = facing === 'user' ? 'environment' : 'user';
        try {
            await voice.disableWebcam();
            await voice.enableWebcam();
        } catch (err) { console.warn('flip', err); }
        layer.dataset.shape = '';
        paintCall();
    });
    layer.querySelector('[data-full]')?.addEventListener('click', () => {
        const video = layer.querySelector('.tile.main video');
        // iPhone Safari only fullscreens a <video>, and through its own prefixed call.
        if (video?.webkitEnterFullscreen) video.webkitEnterFullscreen();
        else layer.querySelector('.tile.main')?.requestFullscreen?.().catch(() => {});
    });
}

/* ── go ─────────────────────────────────────────────────────────────────────── */

window.addEventListener('pageshow', () => { if (!document.hidden) clearNotifications(); });
boot().catch((err) => {
    console.error(err);
    app.innerHTML = installView({ state: 'bad' });
});

export const VERSION = typeof __WEAVE_VERSION__ === 'string' ? __WEAVE_VERSION__ : '0.0.0';
