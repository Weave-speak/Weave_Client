// Strong noise suppression, on the audio thread: RNNoise, a small neural network that tells
// a voice from everything else and turns down the everything else.
//
// WHY THIS EXISTS BESIDE THE GATE. A gate passes everything or nothing. It can silence a fan
// between sentences and can do nothing about the same fan underneath one, so the noise goes
// and comes back with every word — more noticeable than leaving it alone. Only something that
// separates the two sounds can help while somebody is talking.
//
// RNNoise works on 480 samples at a time (10 ms at 48 kHz) and the audio thread deals in
// 128, so this is a pair of buffers around one call. Two things about it matter:
//
//   - THE DELAY IS FIXED. Output starts one whole frame behind input, which is the least
//     that can never run dry whatever the block size. RNNoise overlaps its own frames and
//     adds another, so a voice arrives 960 samples (20 ms) later than it was spoken.
//   - IT ONLY UNDERSTANDS 48 kHz, and plenty of sound cards run at 44.1 or 96. The page's
//     audio context stays at the hardware's rate, because pinning it to 48 kHz is what made
//     voices crackle in 0.1.41, so the conversion happens in here and back again. It adds
//     under a millisecond, and nothing at all when the device is already at 48 kHz.
//   - THE WASM IS CALLED DIRECTLY. The package ships a loader too, but it is written for
//     pages and workers and refuses to start anywhere else. The module needs three small
//     imports and exports readable names, so the loader is not missed.
//
// It posts a heartbeat, and nothing is routed through it until one arrives: see denoiser.js.

/* global AudioWorkletProcessor, registerProcessor, sampleRate */

/** RNNoise expects samples on the scale of 16-bit PCM, not Web Audio's -1..1. */
const PCM_SCALE = 32768;

/** The one rate RNNoise was trained at. */
const NETWORK_RATE = 48000;

/** Heartbeats a second. Often enough that a stall is noticed within a sentence. */
const BEATS_PER_SECOND = 4;

/** Zero crossings each side of the conversion filter: well past what a voice can reveal. */
const CROSSINGS = 16;

/**
 * Converts one rate to another, a sample at a time: a windowed-sinc filter, with its
 * coefficients worked out once for each of the positions an output can fall in.
 *
 * Rates are whole numbers of hertz, so those positions repeat exactly (160 of them for
 * 44.1 kHz, one for 96) and the clock can never drift.
 */
export class Resampler {
    constructor(from, to) {
        let divisor = from;
        for (let rest = to; rest;) [divisor, rest] = [rest, divisor % rest];
        this.up = to / divisor;
        this.down = from / divisor;
        if (this.up > 1000) throw new Error(`cannot convert ${from} Hz`);

        // Below both rates' limits, or what does not fit in the lower one folds back as noise.
        const cutoff = Math.min(1, to / from) * 0.94;
        this.half = Math.ceil(CROSSINGS * Math.max(1, from / to));
        this.taps = this.half * 2;
        this.table = new Float32Array(this.up * this.taps);
        for (let phase = 0; phase < this.up; phase += 1) {
            let sum = 0;
            for (let k = 0; k < this.taps; k += 1) {
                const t = k - this.half + phase / this.up;
                const x = Math.PI * cutoff * t;
                const window = 0.42 + 0.5 * Math.cos((Math.PI * t) / this.half)
                    + 0.08 * Math.cos((2 * Math.PI * t) / this.half);
                const weight = (x === 0 ? 1 : Math.sin(x) / x) * window;
                this.table[phase * this.taps + k] = weight;
                sum += weight;
            }
            for (let k = 0; k < this.taps; k += 1) this.table[phase * this.taps + k] /= sum;
        }
        this.history = new Float32Array(this.taps * 2);   // written twice, so it reads unbroken
        this.at = 0;
        this.time = 0;
        this.out = new Float32Array(Math.ceil(this.up / this.down) + 1);
    }

    /** Take one sample. Returns how many are now in `out`: often one, sometimes none or more. */
    push(sample) {
        this.at = (this.at === 0 ? this.taps : this.at) - 1;
        this.history[this.at] = sample;
        this.history[this.at + this.taps] = sample;
        let count = 0;
        while (this.time < this.up) {
            const row = this.time * this.taps;
            let sum = 0;
            for (let k = 0; k < this.taps; k += 1) sum += this.table[row + k] * this.history[this.at + k];
            this.out[count] = sum;
            count += 1;
            this.time += this.down;
        }
        this.time -= this.up;
        return count;
    }
}

class Denoiser extends AudioWorkletProcessor {
    constructor(options) {
        super();
        this.ready = false;
        this.stopped = false;
        this.samplesSinceBeat = 0;
        this.port.onmessage = (event) => { if (event.data === 'stop') this.stopped = true; };
        try {
            this.start(options.processorOptions.wasm);
            this.ready = true;
        } catch (err) {
            // Said rather than thrown: a page whose policy forbids wasm lands here, and the
            // reason belongs in the log. No heartbeat follows, so nothing is routed this way.
            this.port.postMessage({ error: String(err?.message ?? err) });
        }
    }

    start(bytes) {
        // Compiled here, synchronously: it is 157 KB, and it happens before any audio flows.
        const { exports: rnnoise } = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
            env: {
                emscripten_memcpy_big: (to, from, size) => {
                    new Uint8Array(rnnoise.memory.buffer).copyWithin(to, from, from + size);
                },
                // Refused. Everything is allocated once, below, and growing the memory would
                // detach the two views process() reads through.
                emscripten_resize_heap: () => 0,
                __assert_fail: () => { throw new Error('RNNoise assertion failed'); },
            },
        });
        rnnoise.emscripten_stack_init();
        rnnoise.__wasm_call_ctors();

        this.rnnoise = rnnoise;
        this.frameSize = rnnoise.rnnoise_get_frame_size();
        this.state = rnnoise.rnnoise_create(0);
        this.inPointer = rnnoise.malloc(this.frameSize * 4);
        this.outPointer = rnnoise.malloc(this.frameSize * 4);
        if (!this.state || !this.inPointer || !this.outPointer) throw new Error('RNNoise could not allocate');
        this.frameIn = new Float32Array(rnnoise.memory.buffer, this.inPointer, this.frameSize);
        this.frameOut = new Float32Array(rnnoise.memory.buffer, this.outPointer, this.frameSize);

        // One position serves both buffers: a sample goes into frameIn as the one a frame
        // older comes out of `playing`, so neither can overrun and the delay cannot drift.
        this.playing = new Float32Array(this.frameSize);
        this.position = 0;

        if (sampleRate === NETWORK_RATE) return;
        this.toNetwork = new Resampler(sampleRate, NETWORK_RATE);
        this.fromNetwork = new Resampler(NETWORK_RATE, sampleRate);
        // Converting there and back returns a sample for each one given, but not always at the
        // same moment. Starting a few behind means there is always one to play.
        this.queue = new Float32Array(1024);
        this.queued = Math.ceil(sampleRate / NETWORK_RATE) * 2 + 2;
        this.played = 0;
    }

    /** One full frame through the network. */
    denoiseFrame() {
        this.rnnoise.rnnoise_process_frame(this.state, this.outPointer, this.inPointer);
        // The network carries its state from frame to frame, so one bad sample would be
        // silence or noise for the rest of the call. Start it again instead.
        if (!Number.isFinite(this.frameOut[0]) || !Number.isFinite(this.frameOut[this.frameSize - 1])) {
            this.rnnoise.rnnoise_destroy(this.state);
            this.state = this.rnnoise.rnnoise_create(0);
            this.playing.fill(0);
            return;
        }
        this.playing.set(this.frameOut);
    }

    /** Give the network one sample; take the one from a frame ago. */
    exchange(sample) {
        const older = this.playing[this.position];
        this.frameIn[this.position] = sample;
        this.position += 1;
        if (this.position === this.frameSize) {
            this.denoiseFrame();
            this.position = 0;
        }
        return older;
    }

    /** The same, for a device at some other rate. */
    exchangeConverted(sample) {
        const { toNetwork, fromNetwork, queue } = this;
        const arriving = toNetwork.push(sample);
        for (let i = 0; i < arriving; i += 1) {
            const leaving = fromNetwork.push(this.exchange(toNetwork.out[i]));
            for (let j = 0; j < leaving; j += 1) {
                queue[this.queued] = fromNetwork.out[j];
                this.queued = (this.queued + 1) % queue.length;
            }
        }
        const next = queue[this.played];
        this.played = (this.played + 1) % queue.length;
        return next;
    }

    process(inputs, outputs) {
        if (this.stopped || !this.ready) return false;
        const to = outputs[0][0];
        // An input with nothing connected is an empty list. Silence still goes through, so
        // the end of the last word is not left behind in the buffer.
        const from = inputs[0][0];

        for (let i = 0; i < to.length; i += 1) {
            const sample = from ? from[i] * PCM_SCALE : 0;
            to[i] = (this.queue ? this.exchangeConverted(sample) : this.exchange(sample)) / PCM_SCALE;
        }

        this.samplesSinceBeat += to.length;
        if (this.samplesSinceBeat >= sampleRate / BEATS_PER_SECOND) {
            this.samplesSinceBeat = 0;
            this.port.postMessage({ beat: true });
        }
        return true;
    }
}

registerProcessor('weave-denoiser', Denoiser);
