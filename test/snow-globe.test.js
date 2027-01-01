// The snow globe: still until somebody talks, stirred while they do, settling afterwards,
// with one snowman for everybody who is here. The picture is the picture's business; what
// is pinned is what it says about the room, and that a globe at rest costs nothing to show.

import test from 'node:test';
import assert from 'node:assert/strict';

import { SnowGlobe, Snow, places, STIR_AT } from '../src/ui/snow-globe.js';
import { lightAt, moonPhase, moonLit } from '../src/ui/globe-art.js';

/** The same numbers every run. */
function seeded(seed = 7) {
    let s = seed;
    return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

const run = (snow, seconds, noise) => {
    for (let t = 0; t < seconds; t += 1 / 30) snow.step(1 / 30, noise);
    return snow;
};

test('snow nobody has disturbed does not move at all', () => {
    const snow = new Snow(200, seeded());
    const before = JSON.stringify(snow.flakes);
    assert.equal(run(snow, 5, 0).flying, 0);
    assert.equal(JSON.stringify(snow.flakes), before);
});

test('a fan or an open microphone is not noise', () => {
    assert.equal(run(new Snow(200, seeded()), 5, STIR_AT * 0.9).flying, 0);
});

test('talking stirs it for as long as it goes on, and then it all comes down, slowly', () => {
    const snow = new Snow(300, seeded());
    run(snow, 6, 0.6);
    assert.ok(snow.flying > 200, `${snow.flying} in the air while somebody talks`);
    run(snow, 2, 0);
    assert.ok(snow.flying > 60, 'not dropped the moment they stop');
    run(snow, 60, 0);
    assert.equal(snow.flying, 0);
    assert.equal(snow.energy, 0);
});

test('no flake ever leaves the glass', () => {
    const snow = new Snow(300, seeded());
    for (let i = 0; i < 20; i += 1) {
        run(snow, 1, 1);
        for (const f of snow.flakes) assert.ok(Math.hypot(f.x, f.y, f.z) <= 0.96);
    }
});

test('everybody gets a place to stand, inside the globe, however many there are', () => {
    assert.deepEqual(places(0), []);
    for (const n of [1, 2, 7, 25, 80]) {
        const slots = places(n);
        assert.equal(slots.length, n);
        for (const s of slots) {
            assert.ok(Math.hypot(s.x, s.y) < 1, `${n}: ${s.x}, ${s.y}`);
            assert.ok(s.s > 0.04 && s.s <= 0.52);
        }
    }
});

test('it is dark at night, light by day, and never jumps in between', () => {
    assert.equal(lightAt(0).night, 1);
    assert.equal(lightAt(23).night > 0.8, true);
    assert.equal(lightAt(12).night, 0);
    assert.deepEqual(lightAt(24), lightAt(0));
    const bright = (c) => c.reduce((a, b) => a + b, 0);
    assert.ok(bright(lightAt(12).low) > bright(lightAt(0).low) * 2);
    for (let h = 0; h < 24; h += 0.25) {
        const a = lightAt(h);
        const b = lightAt(h + 0.25);
        for (const key of ['top', 'low', 'lit']) a[key].forEach((v, i) => assert.ok(Math.abs(v - b[key][i]) < 25, `${key} at ${h}`));
    }
});

test('the moon is the real one', () => {
    // From the almanac: [moment, phase], to within half a day.
    for (const [when, phase] of [
        ['2024-04-08T18:21Z', 0], ['2024-09-18T02:34Z', 0.5], ['2025-03-14T06:55Z', 0.5],
        ['2026-08-12T17:37Z', 0], ['2026-08-28T04:18Z', 0.5],
    ]) {
        const off = Math.abs(moonPhase(new Date(when)) - phase);
        assert.ok(Math.min(off, 1 - off) < 0.006, `${when}: ${moonPhase(new Date(when))}`);
    }
    // Half lit a week after new, growing; and a week after full, going.
    const grows = moonPhase(new Date('2024-04-15T19:13Z'));
    assert.ok(Math.abs(grows - 0.25) < 0.006 && Math.abs(moonLit(grows) - 0.5) < 0.03, String(grows));
    assert.ok(Math.abs(moonPhase(new Date('2024-09-24T18:50Z')) - 0.75) < 0.006);
});

/** A canvas that counts how often it is cleared, and takes any drawing at all. */
function fakeCanvas() {
    const calls = { clearRect: 0, colours: new Set() };
    const gradient = { addColorStop(_, c) { const m = /^hsla\((\d+),/.exec(c); if (m) calls.colours.add(m[1]); } };
    const ctx = new Proxy({ globalAlpha: 1 }, {
        get(t, key) {
            if (key === 'clearRect') return () => { calls.clearRect += 1; };
            if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
            if (key === 'getTransform') return () => ({ a: 200 });
            return key in t ? t[key] : () => {};
        },
        set(t, key, value) { t[key] = value; return true; },
    });
    return { clientWidth: 400, clientHeight: 300, width: 0, height: 0, style: {}, getContext: () => ctx, calls };
}

function harness(t, opts) {
    const canvas = fakeCanvas();
    // The still parts are painted to canvases of their own.
    const before = globalThis.document;
    const off = fakeCanvas();
    globalThis.document = { createElement: () => off };
    t.after(() => { globalThis.document = before; });
    let pending = null;
    let clock = 1000;
    const globe = new SnowGlobe(canvas, {
        random: seeded(),
        reduceMotion: false,
        document: null,
        hour: () => 12,
        raf: (fn) => { pending = fn; return 1; },
        cancelRaf: () => { pending = null; },
        ...opts,
    });
    return { globe, canvas, off, run(seconds) { for (let s = 0; s < seconds; s += 1 / 30) { clock += 1000 / 30; const fn = pending; pending = null; fn?.(clock); } } };
}

test('there is a snowman for each person, and it goes when they do', (t) => {
    let here = [{ id: 'ana', hue: 10 }, { id: 'kes', hue: 120 }, { id: 'moth', hue: 250 }];
    const h = harness(t, { getState: () => ({ participants: here, noise: 0 }) });
    h.globe.start();
    h.run(5);
    assert.equal(h.globe.men.size, 3);
    assert.deepEqual([...h.off.calls.colours].sort(), ['10', '120', '250'], 'each in their own colour');
    here = here.slice(1);
    h.run(8);
    assert.deepEqual([...h.globe.men.keys()], ['kes', 'moth']);
});

test('a globe at rest by day is drawn once and then left alone, until something happens', (t) => {
    let noise = 0;
    const h = harness(t, { getState: () => ({ participants: [{ id: 'ana', hue: 10 }], noise }) });
    h.globe.start();
    h.run(8);
    const settled = h.canvas.calls.clearRect;
    h.run(5);
    assert.equal(h.canvas.calls.clearRect, settled, 'nothing moved, so nothing was drawn');
    noise = 0.5;
    h.run(1);
    assert.ok(h.canvas.calls.clearRect > settled + 20);

    // Stopping clears the canvas, so starting again has to draw even with nothing to move.
    noise = 0;
    h.run(50);
    h.globe.stop();
    assert.equal(h.canvas.style.opacity, '', 'the strands get their canvas back as it was');
    const stopped = h.canvas.calls.clearRect;
    h.globe.start();
    h.run(0.1);
    assert.ok(h.canvas.calls.clearRect > stopped);
});

test('at night only the northern lights move, a few times a second, and not with reduced motion', (t) => {
    for (const [reduceMotion, least, most] of [[false, 20, 45], [true, 0, 0]]) {
        const h = harness(t, { reduceMotion, hour: () => 23, getState: () => ({ participants: [{ id: 'ana', hue: 10 }], noise: 0 }) });
        h.globe.start();
        h.run(8);
        const settled = h.canvas.calls.clearRect;
        h.run(5);
        const drawn = h.canvas.calls.clearRect - settled;
        assert.ok(drawn >= least && drawn <= most, `${drawn} drawings in five quiet seconds`);
    }
});

test('the light follows the clock', (t) => {
    let hour = 12;
    const h = harness(t, { hour: () => hour, getState: () => ({ participants: [], noise: 0 }) });
    h.globe.start();
    h.run(1);
    assert.equal(h.globe.light.night, 0);
    hour = 22;
    h.run(1);
    assert.ok(h.globe.light.night > 0.8);
});

test('with reduced motion the snow is never stirred', (t) => {
    const h = harness(t, { reduceMotion: true, getState: () => ({ participants: [{ id: 'ana', hue: 10 }], noise: 1 }) });
    h.globe.start();
    h.run(5);
    assert.ok(h.globe.snow.flakes.every((f) => f.lying));
});
