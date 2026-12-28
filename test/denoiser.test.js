// The denoiser: the real RNNoise, driven the way the audio thread drives it, and the rules
// about when a voice may be trusted to it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { createDenoiser } from '../src/media/denoiser.js';

const RATE = 48000;

const wasm = await readFile(new URL('../node_modules/@shiguredo/rnnoise-wasm/dist/rnnoise_simd.wasm', import.meta.url));

let Denoiser = null;
globalThis.AudioWorkletProcessor = class {
    constructor() { this.posted = []; this.port = { postMessage: (m) => this.posted.push(m), onmessage: null }; }
};
globalThis.sampleRate = RATE;
globalThis.registerProcessor = (_name, ctor) => { Denoiser = ctor; };
const { Resampler } = await import('../src/media/denoise-worklet.js');

const make = (bytes = wasm) => new Denoiser({ processorOptions: { wasm: bytes } });

function run(processor, input, size = 128) {
    const output = new Float32Array(input.length);
    for (let i = 0; i + size <= input.length; i += size) {
        processor.process([[input.subarray(i, i + size)]], [[output.subarray(i, i + size)]]);
    }
    return output;
}

/** Repeatable noise with a fan's shape: most of it low, and none of it changing. */
function fan(seconds, rmsDb) {
    let seed = 1;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    const samples = new Float32Array(seconds * RATE);
    let low = 0;
    for (let i = 0; i < samples.length; i += 1) {
        low = 0.94 * low + Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
        samples[i] = low;
    }
    const scale = 10 ** (rmsDb / 20) / rms(samples);
    return samples.map((v) => v * scale);
}
const rms = (samples) => Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
const db = (value) => 20 * Math.log10(value);

test('a fan is taken well below where the browser leaves it', () => {
    const input = fan(4, -40);
    const output = run(make(), input);
    // The second half: the network needs a moment to hear what kind of room it is in.
    const half = input.length / 2;
    const reduction = db(rms(input.subarray(half))) - db(rms(output.subarray(half)));
    assert.ok(reduction > 15, `a steady fan came down by only ${reduction.toFixed(1)} dB`);
});

test('every sample that goes in comes out, one frame later, whatever the block size', () => {
    // Around the network rather than through it: with the frame passed straight across, what
    // is left is the buffering, and that has to lose and invent nothing.
    for (const size of [128, 256, 100]) {
        const processor = make();
        processor.denoiseFrame = function passThrough() { this.playing.set(this.frameIn); };
        const input = Float32Array.from({ length: size * 40 }, (_, i) => ((i % 1000) + 1) / 2048);
        const output = run(processor, input, size);
        assert.ok(output.subarray(0, 480).every((v) => v === 0), 'silence first, never rubbish');
        assert.deepEqual(output.subarray(480), input.subarray(0, input.length - 480), `blocks of ${size}`);
    }
});

test('sound cards at other rates get it too, with the voice unchanged by the trip', () => {
    // Found on a real machine at 96 kHz, where the first version refused to run at all.
    for (const rate of [16000, 44100, 88200, 96000, 192000]) {
        globalThis.sampleRate = rate;
        const processor = make();
        processor.denoiseFrame = function passThrough() { this.playing.set(this.frameIn); };
        const tone = Float32Array.from({ length: rate }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 1000 * i) / rate));
        const output = run(processor, tone).subarray(rate / 2, rate / 2 + rate / 4);
        // Matched against a tone of any phase: only the delay may have changed. A sample
        // dropped or repeated anywhere in here would show up as a large remainder.
        let s = 0; let c = 0;
        output.forEach((v, i) => { const a = (2 * Math.PI * 1000 * i) / rate; s += v * Math.sin(a); c += v * Math.cos(a); });
        s *= 2 / output.length; c *= 2 / output.length;
        const left = output.map((v, i) => { const a = (2 * Math.PI * 1000 * i) / rate; return v - s * Math.sin(a) - c * Math.cos(a); });
        assert.ok(Math.abs(Math.hypot(s, c) - 0.3) < 0.002, `${rate} Hz: same loudness`);
        assert.ok(rms(left) < 0.0005, `${rate} Hz: and nothing added (${rms(left)})`);
    }
    globalThis.sampleRate = RATE;
});

test('what will not fit in the lower rate is removed, not folded back into the voice', () => {
    const down = new Resampler(96000, 48000);
    const out = [];
    for (let i = 0; i < 96000; i += 1) {
        const count = down.push(Math.sin((2 * Math.PI * 30000 * i) / 96000));
        for (let j = 0; j < count; j += 1) out.push(down.out[j]);
    }
    assert.equal(out.length, 48000);
    assert.ok(db(rms(out.slice(1000))) < -60);
});

test('one bad sample does not end the call', () => {
    const processor = make();
    run(processor, Float32Array.from({ length: 480 * 4 }, () => NaN), 480);
    const after = run(processor, fan(1, -20), 480);
    assert.ok(after.every(Number.isFinite), 'no lasting NaN');
    assert.ok(after.some((v) => v !== 0), 'and not silence for ever either');
});

test('it beats while it runs, and says why when it cannot start', () => {
    const processor = make();
    run(processor, new Float32Array(RATE));
    assert.ok(processor.posted.filter((m) => m.beat).length >= 3);

    const broken = make(new Uint8Array([1, 2, 3]));
    assert.match(broken.posted[0].error, /./);
    assert.equal(broken.process([[new Float32Array(128)]], [[new Float32Array(128)]]), false, 'and lets itself be collected');
});

// ── when it may be trusted ───────────────────────────────────────────────────

function harness({ sampleRate = RATE, loadWasm = async () => new ArrayBuffer(0) } = {}) {
    const live = [];
    const logged = [];
    const gaveUp = [];
    const context = { sampleRate, currentTime: 0, audioWorklet: { addModule: async () => {} } };
    let node = null;
    globalThis.AudioWorkletNode = class {
        constructor() { node = this; this.port = { onmessage: null, postMessage() {} }; }
        disconnect() {}
    };
    const denoiser = createDenoiser(context, {
        attach() {}, onLive: (on) => live.push(on), log: (level, message) => logged.push(message), loadWasm,
        onUnavailable: () => gaveUp.push(true),
    });
    return { denoiser, live, gaveUp, logged, context, say: (data) => node.port.onmessage({ data }), get node() { return node; } };
}
const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });

test('nothing goes through it before its first heartbeat', async () => {
    const h = harness();
    await settle();
    assert.equal(h.denoiser.status, 'starting');
    assert.deepEqual(h.live, []);
    h.say({ beat: true });
    h.say({ beat: true });
    await h.denoiser.settled;
    assert.deepEqual(h.live, [true], 'once, not on every beat');
    h.denoiser.stop();
});

test('a crash, a refusal and a fetch that fails all end in the ordinary sound', async () => {
    const crashed = harness();
    await settle();
    crashed.say({ beat: true });
    crashed.node.onprocessorerror();
    assert.deepEqual(crashed.live, [true, false]);
    crashed.denoiser.stop();

    const refused = harness();
    await settle();
    refused.say({ error: 'wasm is not allowed here' });
    assert.equal(refused.denoiser.status, 'unavailable');
    assert.deepEqual(refused.live, [], 'it was never routed through, so there is nothing to undo');
    assert.match(refused.logged[0], /not allowed here/);
    refused.denoiser.stop();

    const missing = harness({ loadWasm: async () => { throw new Error('404'); } });
    await missing.denoiser.settled;
    assert.equal(missing.denoiser.status, 'unavailable');
    for (const h of [crashed, refused, missing]) {
        assert.equal(h.gaveUp.length, 1, 'said, because the browser suppression has to come back on');
    }
});

test('heartbeats stopping gives the voice back, but a paused context does not count', async () => {
    const h = harness();
    await settle();
    h.say({ beat: true });
    await new Promise((resolve) => { setTimeout(resolve, 700); });
    assert.equal(h.denoiser.status, 'on', 'the audio clock has not moved, so nothing is late');
    h.context.currentTime = 3;
    await new Promise((resolve) => { setTimeout(resolve, 1300); });
    assert.equal(h.denoiser.status, 'unavailable');
    assert.deepEqual(h.live, [true, false]);
    h.say({ beat: true });
    assert.deepEqual(h.live, [true, false, true], 'and one that comes back is used again');
    h.denoiser.stop();
});

