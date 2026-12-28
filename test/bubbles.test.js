// Bubbles: how they move, what the client believes about them, and how they are drawn.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    stepBubbles, clampBubble, randomVelocity, headingOf, BUBBLE_RADIUS,
    throwVelocity, driftFacing, isFlying, calm, MAX_THROW,
} from '../src/ui/bubbles.js';
import {
    emptyBubbles, loadBubbles, applyBubbleFrame, setBubbleMessages, markBubbleRead, anyUnread,
} from '../src/room/bubble-store.js';
import { bubblePopupView, allBubblesView } from '../src/room/views/bubbles.js';
import { adminBubblesPanel } from '../src/settings/admin.js';
import { timeline } from '../src/room/views/timeline.js';

const ball = (x, y, vx = 0, vy = 0, extra = {}) => ({ x, y, vx, vy, r: BUBBLE_RADIUS, ...extra });

/* ── motion ───────────────────────────────────────────────────────────────── */

test('a bubble drifts, and turns back at an edge rather than leaving', () => {
    const b = ball(100, 100, 10, 0);
    stepBubbles([b], 400, 300, 1);
    assert.equal(b.x, 110);

    const edge = ball(390, 100, 20, 0);
    stepBubbles([edge], 400, 300, 1);
    assert.equal(edge.x, 400 - BUBBLE_RADIUS, 'held inside the field');
    assert.ok(edge.vx < 0, 'and heading back in');
});

test('two bubbles that meet push apart and trade the speed between them', () => {
    const a = ball(100, 100, 10, 0);
    const b = ball(130, 100, -10, 0);   // overlapping: 30 apart, 48 needed
    stepBubbles([a, b], 400, 300, 0.001);
    assert.ok(b.x - a.x >= BUBBLE_RADIUS * 2 - 0.001, 'no longer overlapping');
    assert.ok(a.vx < 0 && b.vx > 0, 'head-on, they bounce back the way they came');
});

test('a bubble being held neither drifts nor gets pushed', () => {
    const held = ball(100, 100, 50, 50, { dragging: true });
    const other = ball(110, 100, 0, 0);
    stepBubbles([held, other], 400, 300, 1);
    assert.equal(held.x, 100);
    assert.equal(held.y, 100);
});

test('a field with no size yet moves nothing', () => {
    const b = ball(10, 10, 5, 5);
    stepBubbles([b], 0, 0, 1);
    assert.equal(b.x, 10);
});

test('drift is unhurried, and a resize pulls a bubble back into view', () => {
    for (let i = 0; i < 50; i += 1) {
        const { vx, vy } = randomVelocity();
        const speed = Math.hypot(vx, vy);
        assert.ok(speed >= 8 && speed <= 18, `speed ${speed}`);
    }
    const b = clampBubble(ball(900, -40), 400, 300);
    assert.equal(b.x, 400 - BUBBLE_RADIUS);
    assert.equal(b.y, BUBBLE_RADIUS);
});

test('a bubble says which way it is drifting, and keeps saying it while held', () => {
    assert.equal(headingOf(-3), 'left');
    assert.equal(headingOf(4, 'left'), 'right');
    // Picked up (speed zeroed) or drifting straight down: nothing to turn round for.
    assert.equal(headingOf(0, 'left'), 'left');
    assert.equal(headingOf(0), null);

    const b = ball(390, 100, 20, 0);
    stepBubbles([b], 400, 300, 1);
    assert.equal(headingOf(b.vx, 'right'), 'left', 'turned round at the edge');
});

/* ── throwing ─────────────────────────────────────────────────────────────── */

const speedOf = (b) => Math.hypot(b.vx, b.vy);
/** A pointer moving steadily at (vx, vy) px/s, reported every 10 ms up to t = 200. */
const swing = (vx, vy) => Array.from({ length: 21 }, (_, i) => ({ x: vx * i / 100, y: vy * i / 100, t: i * 10 }));

test('a throw goes the way and at the speed the hand was going', () => {
    const v = throwVelocity(swing(500, -300), 200);
    assert.ok(Math.abs(v.vx - 500) < 1e-6 && Math.abs(v.vy + 300) < 1e-6);
});

test('only the end of the swing counts, not where it began', () => {
    // Left for a while, then a flick to the right.
    const trail = [...swing(-400, 0), { x: -60, y: 0, t: 260 }, { x: -40, y: 0, t: 280 }, { x: -20, y: 0, t: 300 }];
    assert.ok(throwVelocity(trail, 310).vx > 0);
});

test('stopping before letting go, or barely moving, is putting it down', () => {
    assert.equal(throwVelocity(swing(900, 0), 300), null, 'held still for a tenth of a second');
    assert.equal(throwVelocity(swing(900, 0), 260), null, 'and for a little less');
    assert.equal(throwVelocity(swing(30, 0), 200), null, 'a slow placing');
    assert.equal(throwVelocity([], 0), null);
    assert.equal(throwVelocity([{ x: 0, y: 0, t: 0 }], 0), null);
});

test('a throw is capped without changing its direction, however odd the samples', () => {
    const v = throwVelocity(swing(9000, 12000), 200);
    assert.ok(Math.abs(speedOf(v) - MAX_THROW) < 1e-6);
    assert.ok(Math.abs(v.vy / v.vx - 12000 / 9000) < 1e-9);
    // Two reports in the same instant: no dividing by nothing.
    const same = throwVelocity([{ x: 0, y: 0, t: 5 }, { x: 8, y: 0, t: 5 }], 5);
    assert.ok(Number.isFinite(same.vx) && same.vx <= MAX_THROW);
});

test('a throw loses some speed at every edge; a drift loses none', () => {
    for (const [x, y, vx, vy] of [[370, 150, 800, 0], [30, 150, -800, 0], [200, 270, 0, 800], [200, 30, 0, -800]]) {
        const b = ball(x, y, vx, vy);
        stepBubbles([b], 400, 300, 0.016);
        assert.ok(b.vx * vx + b.vy * vy < 0, `turned back from (${vx}, ${vy})`);
        assert.ok(speedOf(b) < 660 && speedOf(b) > 600, `about a fifth gone: ${speedOf(b)}`);
    }
    const drifting = ball(375, 150, 15, 0);
    stepBubbles([drifting], 400, 300, 0.2);
    assert.equal(drifting.vx, -15);
});

test('a throw settles back into an ordinary drift', () => {
    const b = ball(200, 150, 1100, 700);
    let seconds = 0;
    while (isFlying(b) && seconds < 60) { stepBubbles([b], 900, 600, 1 / 60); seconds += 1 / 60; }
    assert.ok(seconds > 1 && seconds < 10, `took ${seconds.toFixed(1)}s`);
    assert.ok(speedOf(b) >= 8 && speedOf(b) <= 19.01);
});

test('settling takes as long at any frame rate', () => {
    const run = (hz) => {
        const b = ball(1e5, 1e5, 1000, 0);
        for (let i = 0; i < hz; i += 1) stepBubbles([b], 1e6, 1e6, 1 / hz);
        return b.vx;
    };
    assert.ok(Math.abs(run(30) - run(120)) < 1e-6);
});

test('no throw, corner or stalled frame gets a bubble out of the chat', () => {
    // A small repeatable generator: a failure here has to be the same failure next time.
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let run = 0; run < 300; run += 1) {
        const w = 60 + random() * 900;
        const h = 60 + random() * 600;
        const list = Array.from({ length: 5 }, () => {
            const angle = random() * Math.PI * 2;
            return ball(random() * w, random() * h, Math.cos(angle) * MAX_THROW, Math.sin(angle) * MAX_THROW);
        });
        for (let i = 0; i < 40; i += 1) {
            stepBubbles(list, w, h, random() < 0.1 ? 5 : 0.016);
            for (const b of list) {
                assert.ok(b.x >= b.r - 1e-6 && b.x <= w - b.r + 1e-6, `x ${b.x} of ${w}`);
                assert.ok(b.y >= b.r - 1e-6 && b.y <= h - b.r + 1e-6, `y ${b.y} of ${h}`);
            }
        }
    }
});

test('a thrown bubble hits what is in its way, even on a slow frame', () => {
    const thrown = ball(100, 150, MAX_THROW, 0);
    const resting = ball(200, 150);
    stepBubbles([thrown, resting], 2000, 300, 0.09);
    assert.ok(resting.vx > 1000, 'knocked on');
    assert.ok(thrown.vx > 0 && thrown.vx < resting.vx, 'and the thrown one follows, slower, not stopped dead');
    assert.ok(thrown.x < resting.x, 'never through it');
});

test('bubbles overlapping but already parting are left to part', () => {
    const a = ball(100, 100, -10, 0);
    const b = ball(130, 100, 10, 0);
    stepBubbles([a, b], 400, 300, 0.001);
    assert.ok(a.vx < 0 && b.vx > 0);
});

test('a bubble that was clicked stays put until something bumps it', () => {
    const b = ball(100, 100);
    for (let i = 0; i < 100; i += 1) stepBubbles([b], 400, 300, 0.05);
    assert.deepEqual([b.x, b.y], [100, 100]);
});

test('put down, it drifts off the way it faces; stopped mid-flight, it keeps only a drift', () => {
    for (let i = 0; i < 30; i += 1) {
        assert.ok(driftFacing('left').vx <= 0);
        assert.ok(driftFacing('right').vx >= 0);
    }
    const b = calm(ball(0, 0, -900, 1200));
    assert.ok(!isFlying(b));
    assert.equal(headingOf(b.vx), 'left');
    assert.equal(calm(ball(0, 0, 10, 0)).vx, 10, 'a drift is left alone');
});

test('a thrown bubble faces the way it flies, and turns round when it bounces', () => {
    const b = ball(300, 100, 900, 0);
    let heading = headingOf(b.vx, 'left');
    assert.equal(heading, 'right');
    for (let i = 0; i < 10; i += 1) { stepBubbles([b], 400, 300, 0.016); heading = headingOf(b.vx, heading); }
    assert.equal(heading, 'left');
});

/* ── what the client knows ────────────────────────────────────────────────── */

const LIST = {
    bubbles: [
        { id: 'b1', name: 'Cats', photo: '/api/bubbles/b1/photo', unread: true },
        { id: 'b2', name: 'Holiday', photo: '/api/bubbles/b2/photo', unread: false },
    ],
    active: ['b2', 'gone'],
};
const loaded = () => loadBubbles(emptyBubbles(), LIST);

test('the list replaces what was known, floating only bubbles that exist', () => {
    const s = loaded();
    assert.equal(s.bubbles.size, 2);
    assert.deepEqual(s.active, ['b2'], 'an id the list does not have cannot float');
    assert.equal(anyUnread(s), true);
});

test('somebody else talking in a bubble you are not looking at is news; your own words are not', () => {
    let s = loaded();
    s = markBubbleRead(s, 'b1');
    s = applyBubbleFrame(s, { type: 'bubbles:message', message: { id: 'm1', bubbleId: 'b2', userId: 'me', body: 'hi', createdAt: 1 } }, { meId: 'me' });
    assert.equal(s.bubbles.get('b2').unread, false, 'your own message');
    s = applyBubbleFrame(s, { type: 'bubbles:message', message: { id: 'm2', bubbleId: 'b2', userId: 'kes', body: 'hi', createdAt: 2 } }, { meId: 'me', openId: 'b2' });
    assert.equal(s.bubbles.get('b2').unread, false, 'arriving in the open conversation is read as it lands');
    s = applyBubbleFrame(s, { type: 'bubbles:message', message: { id: 'm3', bubbleId: 'b2', userId: 'kes', body: 'hi', createdAt: 3 } }, { meId: 'me' });
    assert.equal(s.bubbles.get('b2').unread, true);
    assert.equal(s.bubbles.get('b2').lastMessageAt, 3);
});

test('a message extends a conversation already fetched, and only that', () => {
    let s = loaded();
    const frame = { type: 'bubbles:message', message: { id: 'm1', bubbleId: 'b1', userId: 'kes', body: 'x', createdAt: 1 } };
    s = applyBubbleFrame(s, frame, {});
    assert.equal(s.messages.has('b1'), false, 'one message is not a history; it is fetched whole when opened');
    s = setBubbleMessages(s, 'b1', [{ id: 'm0', bubbleId: 'b1', body: 'older', createdAt: 0 }]);
    s = applyBubbleFrame(s, frame, {});
    s = applyBubbleFrame(s, frame, {});
    assert.deepEqual(s.messages.get('b1').map((m) => m.id), ['m0', 'm1'], 'once, however often it is announced');
});

test('made, rotated, cleared and deleted, as the server says', () => {
    let s = loaded();
    s = applyBubbleFrame(s, { type: 'bubbles:created', bubble: { id: 'b3', name: 'New' } });
    assert.equal(s.bubbles.get('b3').unread, false);
    s = applyBubbleFrame(s, { type: 'bubbles:active', ids: ['b3', 'b1', 'nope'] });
    assert.deepEqual(s.active, ['b3', 'b1']);
    s = setBubbleMessages(s, 'b1', [{ id: 'm', bubbleId: 'b1' }]);
    s = applyBubbleFrame(s, { type: 'bubbles:cleared', id: 'b1' });
    assert.deepEqual(s.messages.get('b1'), []);
    assert.equal(s.bubbles.get('b1').unread, false);
    s = applyBubbleFrame(s, { type: 'bubbles:deleted', id: 'b1' });
    assert.equal(s.bubbles.has('b1'), false);
    assert.deepEqual(s.active, ['b3'], 'a deleted bubble stops floating at once');
});

/* ── drawing ──────────────────────────────────────────────────────────────── */

test('the conversation reads like a channel, and is escaped like one', () => {
    const markup = bubblePopupView({
        bubble: { id: 'b1', name: '<b>Cats</b>' },
        items: [{ kind: 'message', id: 'm1', at: '10:00', author: { username: 'kes', displayName: 'Kestrel' }, text: '<img src=x>', mentions: [] }],
    });
    assert.ok(!markup.includes('<b>Cats</b>'));
    assert.ok(!markup.includes('<img src=x>'));
    assert.match(markup, /class="msg"/, 'the timeline row itself');
    assert.match(markup, /data-bubble-composer/);
    assert.match(bubblePopupView({ bubble: { id: 'b' }, loading: true }), /Loading/);
    assert.match(bubblePopupView({ bubble: { id: 'b' } }), /Nothing said here yet/);
});

test('the list shows every bubble, which are floating, and which have news', () => {
    const markup = allBubblesView({
        bubbles: [
            { id: 'b1', name: 'Cats', unread: true, floating: false, photoUrl: 'blob:x' },
            { id: 'b2', name: 'Holiday', unread: false, floating: true },
        ],
    });
    assert.match(markup, /data-open-bubble="b1"[\s\S]*Cats[\s\S]*all-bubbles-unread/);
    assert.match(markup, /Holiday[\s\S]*floating/);
    assert.match(allBubblesView({ bubbles: [] }), /Settings → Admin → Bubbles/, 'an empty list says where they come from');
});

test('the room has a place for bubbles to drift, over the timeline and outside it', () => {
    const markup = timeline({ room: { id: 'r', name: 'General' } });
    assert.match(markup, /id="bubblesLayer"/);
    assert.ok(markup.indexOf('id="bubblesLayer"') > markup.indexOf('id="timeline"'), 'after it, so it is drawn over it');
    assert.match(markup, /id="allBubblesBtn"[^>]*hidden/, 'the way in is hidden until there are any');
});

/* ── the admin screen ─────────────────────────────────────────────────────── */

test('an administrator can make, clear and delete bubbles, the last two armed first', () => {
    const markup = adminBubblesPanel({
        bubbles: [{ id: 'b1', name: 'Cats', lastMessageAt: null, photoUrl: null }],
        armedKey: 'bubble-delete:b1',
    });
    assert.match(markup, /data-bubble-create/);
    assert.match(markup, /type="file" name="photo"/);
    assert.match(markup, /data-bubble-clear="b1"/);
    assert.match(markup, /Delete bubble\?/, 'the delete is armed');
    assert.match(markup, /nothing said yet/);
});

test('a server without bubbles says why instead of offering a form that fails', () => {
    const markup = adminBubblesPanel({ bubbles: false, unavailable: 'Switch the Bubbles module on.' });
    assert.match(markup, /Switch the Bubbles module on/);
    assert.ok(!markup.includes('data-bubble-create'));
});
