// The guided phone app: its pure parts.
//
// The phrase that opens the map, what each push becomes on the lock screen, what the app
// was opened for, and the screens as markup. The server enforces who she can reach; these
// check that the app presents it properly and never turns a message into markup.

import test from 'node:test';
import assert from 'node:assert/strict';
import { opens, closes, normalisePhrase, OPEN_PHRASE, CLOSE_PHRASE } from '../src/guided/phrase.js';
import { notificationFor, launchQuery } from '../src/guided/notification.js';
import { launchState, normaliseSetupCode, shouldLock, UNLOCK_GRACE_MS } from '../src/guided/launch.js';
import {
    chatView, lockView, callView, messageView, installView, codeView, linkify, threadView, dayLabel,
} from '../src/guided/views.js';

/* ── the phrase ─────────────────────────────────────────────────────────────── */

test('the map opens for the phrase however it is typed or heard', () => {
    for (const said of [
        OPEN_PHRASE,
        'I solemnly swear that I am up to no good.',
        'i solemnly swear i am up to no good',
        "I solemnly swear that I'm up to no good!",
        'I solemnly swear Im up to no good',
        'I solemly swear that I am up to no good',      // one slip, as dictation makes them
        '  I SOLEMNLY SWEAR THAT I AM UP TO NO GOOD  ',
    ]) assert.ok(opens(said), said);
});

test('and stays shut for anything that is not it', () => {
    for (const said of ['', 'hello', 'I solemnly swear', 'up to no good', 'I swear I am good', CLOSE_PHRASE]) {
        assert.equal(opens(said), false, said);
    }
});

test('"Mischief managed" closes it, and nothing much else does', () => {
    assert.ok(closes('Mischief managed'));
    assert.ok(closes('mischief managed!'));
    assert.ok(closes('Mischief manged'));
    assert.equal(closes('mischief'), false);
    assert.equal(closes('I managed it'), false);
    assert.equal(normalisePhrase("I'm here."), 'i am here');
});

/* ── pushes ─────────────────────────────────────────────────────────────────── */

const from = { username: 'ana', displayName: 'Ana' };

test('a message is one banner per conversation, showing what was said', () => {
    const n = notificationFor({ v: 1, kind: 'message', threadId: 't1', from, preview: 'dinner!' });
    assert.equal(n.show.title, 'Ana');
    assert.equal(n.show.options.body, 'dinner!');
    assert.equal(n.show.options.tag, 'thread:t1', 'a burst of messages replaces one notification');
    assert.equal(launchQuery(n.show.options.data), '?thread=t1');
});

test('a ring says who is calling and opens straight onto the answer', () => {
    const n = notificationFor({ v: 1, kind: 'ring', callId: 'C1', call: { type: 'dm', threadId: 't1' }, from });
    assert.equal(n.show.title, 'Ana is calling');
    assert.equal(n.show.options.tag, 'call:C1');
    assert.equal(n.show.options.requireInteraction, true);
    assert.equal(launchQuery(n.show.options.data), '?call=C1&thread=t1');
});

test('a missed call replaces its own ring; a cancel takes the ring down', () => {
    const missed = notificationFor({ v: 1, kind: 'missed', callId: 'C1', call: { type: 'dm', threadId: 't1' }, from });
    assert.equal(missed.show.title, 'Missed call from Ana');
    assert.equal(missed.show.options.tag, 'call:C1');
    assert.deepEqual(notificationFor({ v: 1, kind: 'ring_cancel', callId: 'C1', from }), { close: 'call:C1' });
});

test('anything unrecognised is null, for the worker to show its plain fallback', () => {
    assert.equal(notificationFor(null), null);
    assert.equal(notificationFor({ kind: 'something-new' }), null);
});

/* ── launching ──────────────────────────────────────────────────────────────── */

test('the setup code is found in the link or in the Home Screen address, as typed', () => {
    assert.equal(launchState({ hash: '#setup=ABCDE12345', search: '' }).setupCode, 'ABCDE12345');
    assert.equal(launchState({ hash: '', search: '?setup=abcde-12345' }).setupCode, 'ABCDE12345');
    assert.equal(launchState({ hash: '', search: '' }).setupCode, null);
    assert.equal(normaliseSetupCode('ooooo-lllll'), '0000011111', 'look-alike letters read as digits, like the server');
    assert.equal(normaliseSetupCode('short'), null);
    assert.deepEqual(launchState({ hash: '', search: '?call=C1&thread=t1' }),
        { setupCode: null, call: 'C1', thread: 't1' });
});

test('the map asks for the phrase, except to answer a call or just after it was opened', () => {
    const now = 1_000_000_000;
    assert.equal(shouldLock({ now }), true, 'a cold start');
    assert.equal(shouldLock({ launchedForCall: true, now }), false, 'a call cannot wait for a phrase');
    assert.equal(shouldLock({ unlockedAt: now - 60_000, now }), false, 'back from another app');
    assert.equal(shouldLock({ unlockedAt: now - UNLOCK_GRACE_MS - 1, now }), true, 'gone long enough');
});

/* ── screens ────────────────────────────────────────────────────────────────── */

const guardian = { id: 'g', username: 'ana', displayName: 'Ana', avatar: null };

test('a message is never markup: it is escaped, and its links are made links', () => {
    const html = linkify('<img src=x onerror=alert(1)> see https://example.com/a?b=1&c=2.');
    assert.ok(!html.includes('<img'), 'tags arrive as text');
    assert.match(html, /<a href="https:\/\/example\.com\/a\?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">/);
    assert.ok(html.endsWith('.'), 'trailing punctuation is not part of the link');
});

test('a YouTube link plays inline; an ordinary link waits for its preview card', () => {
    const yt = messageView({ id: 'm', authorId: 'g', body: 'look https://youtu.be/dQw4w9WgXcQ', createdAt: 0 });
    assert.match(yt, /<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ"/);
    const plain = messageView({ id: 'm', authorId: 'g', body: 'https://example.com', createdAt: 0 });
    assert.match(plain, /data-preview="https:\/\/example\.com"[^>]*hidden/);
});

test('a picture message is a hook for the controller to fill, never a bare URL', () => {
    const html = messageView({ id: 'm', authorId: 'g', body: '', createdAt: 0,
        attachment: { id: 'a1', name: 'cat.gif', mime: 'image/gif' } });
    assert.match(html, /<img data-upload="a1" alt="cat\.gif">/);
    assert.ok(!html.includes('src='), 'an <img src> cannot carry the token; main.js fills it');
});

test('the chat is one conversation: a name, a call, a video call, and the thread', () => {
    const html = chatView({
        guardian, online: true, meId: 'me', notify: 'ask',
        messages: [{ id: '1', authorId: 'g', body: 'hi', createdAt: Date.now() }],
    });
    assert.match(html, /Ana/);
    assert.match(html, /data-call="audio"/);
    assert.match(html, /data-call="video"/);
    assert.match(html, /data-notify/, 'asks for notifications with a button, as iOS requires');
    assert.match(html, /here now/);
    for (const absent of ['channel', 'room', 'member', 'server']) {
        assert.ok(!new RegExp(absent, 'i').test(html), `no mention of ${absent}`);
    }
});

test('messages sit on the side of whoever wrote them, under a day heading', () => {
    const now = Date.UTC(2026, 11, 14, 12);
    const html = threadView([
        { id: '1', authorId: 'g', body: 'from him', createdAt: now - 86_400_000 },
        { id: '2', authorId: 'me', body: 'from me', createdAt: now },
    ], 'me', now);
    assert.match(html, /Yesterday[\s\S]*class="msg theirs[\s\S]*Today[\s\S]*class="msg mine/);
    assert.equal(dayLabel(now, now), 'Today');
});

test('the lock is blank until the phrase, with a microphone only where speech exists', () => {
    assert.ok(!lockView({ canListen: false }).includes('data-listen'));
    assert.match(lockView({ canListen: true }), /data-listen/);
    assert.match(lockView({ wrong: true }), /stays blank/);
    assert.ok(!lockView({}).includes('Ana'), 'nothing of the conversation shows through');
});

test('an incoming call can be answered with or without video, or declined', () => {
    const html = callView({ phase: 'incoming', guardian });
    assert.match(html, /data-accept="audio"/);
    assert.match(html, /data-accept="video"/);
    assert.match(html, /data-decline/);
});

test('a live call has no screen-share button: an iPhone browser cannot share its screen', () => {
    const html = callView({ phase: 'live', guardian, remote: { screen: true, webcam: true }, camOn: true });
    assert.match(html, /data-video="screen"/, 'his shared screen fills the stage');
    assert.match(html, /class="tile pip" data-video="webcam"/, 'with his camera in a corner');
    assert.ok(!/data-share|screen share/i.test(html));
});

test('the install page explains the Home Screen, or says plainly the link is spent', () => {
    assert.match(installView({ state: 'ready', guardian: 'Ana', code: 'ABCDE-12345' }), /Add to Home Screen/);
    assert.match(installView({ state: 'ready', guardian: 'Ana', code: 'ABCDE-12345' }), /ABCDE-12345/);
    assert.match(installView({ state: 'bad' }), /used or has expired/);
});

test('every form on the map has exactly one submit button, and no button says its type twice', () => {
    // A button with two type attributes takes the FIRST: the lock's Open once read
    // type="button" type="submit", and pressing it did nothing at all.
    const screens = [
        lockView({ canListen: true }), codeView({}),
        chatView({ guardian, notify: 'ask', messages: [] }),
    ];
    for (const html of screens) {
        for (const tag of html.match(/<button[^>]*>/g) ?? []) {
            assert.ok((tag.match(/\btype=/g) ?? []).length === 1, tag);
        }
        for (const form of html.match(/<form[\s\S]*?<\/form>/g) ?? []) {
            assert.equal((form.match(/type="submit"/g) ?? []).length, 1, form.slice(0, 60));
        }
    }
});
