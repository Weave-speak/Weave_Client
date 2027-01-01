// Frost on the window: nothing while somebody is there, creeping in from the edges while
// nobody is, never far enough to be in the way, and gone when they come back.

import test from 'node:test';
import assert from 'node:assert/strict';

import { frostAt, frostPattern, createFrost, FROST_AFTER_MS, FROST_GROWS_MS } from '../src/ui/frost.js';

function seeded(s = 9) {
    return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

test('there is none until somebody has been gone for a while, and then it only grows', () => {
    assert.equal(frostAt(0), 0);
    assert.equal(frostAt(FROST_AFTER_MS), 0);
    let last = 0;
    for (let t = FROST_AFTER_MS + 1000; t <= FROST_AFTER_MS + FROST_GROWS_MS; t += 1000) {
        const now = frostAt(t);
        assert.ok(now > last);
        last = now;
    }
    assert.equal(last, 1);
    assert.equal(frostAt(24 * 3600_000), 1);
});

test('the pattern freezes in order, and keeps to the edges', () => {
    for (const [w, h] of [[1280, 800], [412, 860], [2560, 1440]]) {
        const all = frostPattern(w, h, seeded());
        assert.ok(all.length > 1000 && all.length < 120_000, `${all.length} strokes`);
        for (let i = 1; i < all.length; i += 1) assert.ok(all[i].t >= all[i - 1].t);
        const reach = Math.min(w, h) * 0.3;
        for (const s of all) {
            assert.ok(s.t >= 0 && s.t <= 1);
            assert.ok(s.x1 < reach || s.x1 > w - reach || s.y1 < reach || s.y1 > h - reach, 'the middle stays clear');
        }
    }
});

/** Enough of a page to lay a canvas on. */
function page() {
    const listeners = new Map();
    const canvases = [];
    const ctx = new Proxy({ strokes: 0 }, { get: (o, k) => (k === 'stroke' ? () => { o.strokes += 1; } : k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
    const before = { window: globalThis.window, document: globalThis.document };
    globalThis.window = {
        innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
        addEventListener: (e, fn) => listeners.set(e, fn), removeEventListener: (e) => listeners.delete(e),
    };
    globalThis.document = {
        body: { append: (c) => canvases.push(c) },
        createElement: () => { const c = { style: {}, setAttribute() {}, getContext: () => ctx, remove() { canvases.splice(canvases.indexOf(c), 1); } }; return c; },
    };
    return { listeners, canvases, ctx, restore: () => Object.assign(globalThis, before) };
}

test('it is laid while nobody is there, drawn only where it is new, and melts on a touch', (t) => {
    const p = page();
    t.after(p.restore);
    let idle = 0;
    let wanted = true;
    const frost = createFrost({ idleMs: () => idle, wanted: () => wanted, random: seeded() });
    t.after(() => frost.destroy());

    frost.tick();
    assert.equal(p.canvases.length, 0, 'nothing on the page while somebody is there');

    idle = FROST_AFTER_MS + FROST_GROWS_MS / 2;
    frost.tick();
    assert.equal(p.canvases.length, 1);
    assert.match(p.canvases[0].style.cssText, /pointer-events:none/, 'it takes no clicks');
    const drawn = p.ctx.strokes;
    assert.ok(drawn > 100);
    frost.tick();
    assert.equal(p.ctx.strokes, drawn, 'the same moment again draws nothing');

    // Out of sight, nothing is touched: not grown, and not cleared either.
    wanted = null;
    idle += 60_000;
    frost.tick();
    assert.equal(p.ctx.strokes, drawn);
    assert.equal(p.canvases.length, 1);

    wanted = true;
    p.listeners.get('pointermove')();
    assert.equal(p.canvases[0].style.opacity, '0', 'melting');

    idle = FROST_AFTER_MS + 60_000;
    frost.tick();
    wanted = false;
    frost.tick();
    assert.equal(p.canvases.filter((c) => c.style.opacity !== '0').length, 0, 'another skin takes it straight off');
});
