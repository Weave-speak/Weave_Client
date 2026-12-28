// The microphone chain: what sits between the device and the room.
//
//   device → [denoiser] → [input gain 0–2×] → [optional: highpass → compressor → trim]
//            → [noise gate] → destination → the producer's track
//
// Chromium's own processing (echo cancellation, noise suppression, auto gain) runs
// INSIDE getUserMedia, before this chain — those stay constraints. This chain adds the
// four things constraints cannot do: suppression strong enough for a fan (Chromium's own
// stops at 18 dB), a boost past unity for quiet microphones, a gate with a threshold the
// user can SEE against a live meter, and an opt-in tone shaping that stops one shouty person
// blasting the channel.
//
// The denoiser comes FIRST, so everything after it works on a voice rather than on a voice
// and a fan: the shaping lifts quiet sounds by about 6 dB and would lift the noise with
// them, and the gate and its meter get a gap between "talking" and "not" to put a line in.
//
// The chain is built once and adjusted live: changing gain nudges an AudioParam, toggling
// the gate flips a parameter, toggling the shaping rewires three nodes — nothing
// re-produces, nothing re-prompts, and the person keeps talking through every adjustment.
// That is worth protecting, and it is why the shaping is Web Audio rather than the codec
// options the web app uses for the same feature: a codec option is negotiated once at
// produce() time, so changing one costs a closed producer and a gap in the conversation.

import { createDenoiser } from './denoiser.js';

// ── the one number ───────────────────────────────────────────────────────────
//
// THE METER AND THE GATE MUST BE THE SAME MEASUREMENT. They were not, in three separate
// ways at once, and together they made the gate impossible to set:
//
//   1. The meter was tapped on the RAW microphone while the gate reads the signal AFTER
//      the input gain. So turning the gain down did change what the gate heard and the bar
//      never moved — the one control that is supposed to make the threshold legible was
//      reporting a different signal from the one being judged.
//   2. The meter reported RMS x4 — about 12 dB hot — against a threshold in true dBFS.
//      Ordinary room noise at -45 dBFS drew a bar at 96% of full scale, so there was
//      almost no usable travel left to put the line in.
//   3. The meter measured RMS and the gate measured PEAK. The gap between those depends on
//      the signal (~5 dB for steady noise, ~12 dB for speech), so the line meant something
//      different depending on what was making the sound.
//
// Now there is one definition, used by all three: PEAK level, in true dBFS, measured at
// the gate's own input. "Drag the line to just above where the bar rests" is a true
// instruction rather than an approximation.

/** Quietest and loudest thresholds the sensitivity slider can ask for, in dBFS. */
export const GATE_FLOOR_DB = -80;
export const GATE_CEILING_DB = -20;

/**
 * Map the settings slider (0–100) onto a gate threshold in dBFS.
 *
 * The range used to be -100 to -30, and the top was the real problem: -30 dBFS is BELOW
 * the peak level of ordinary room noise on a hot microphone, so at any setting on the
 * slider the gate simply never closed. Measured: broadband noise at -30.7 dBFS RMS stayed
 * open at 100 out of 100. A gate whose maximum cannot reject a fan is not a gate.
 *
 * -20 dBFS at the top will hold against a loud room; -80 at the bottom is below anything a
 * microphone picks up in a quiet one, which is the "never close" end. Linear in dB, which
 * is how ears and meters both think.
 */
export function sensitivityToDb(value) {
    const v = Math.max(0, Math.min(100, Number(value) || 0));
    return GATE_FLOOR_DB + (v * ((GATE_CEILING_DB - GATE_FLOOR_DB) / 100));
}

/**
 * Map a measured level in dBFS onto the meter's 0–100 width.
 *
 * The exact inverse of sensitivityToDb, and exported so the settings panel cannot drift
 * from it. It drifting is not hypothetical: the panel carried its own copy of this
 * arithmetic against a scale the gate had never used.
 */
export function dbToMeterPercent(db) {
    const value = Number(db);
    if (!Number.isFinite(value)) return 0;
    const pct = ((value - GATE_FLOOR_DB) / (GATE_CEILING_DB - GATE_FLOOR_DB)) * 100;
    return Math.max(0, Math.min(100, pct));
}

/** A linear level (0–1) as dBFS, with a floor rather than -Infinity for silence. */
export function levelToDb(level) {
    const value = Number(level);
    return value > 0 ? Math.max(GATE_FLOOR_DB, 20 * Math.log10(value)) : GATE_FLOOR_DB;
}

/** Map a gain slider (0–200, 100 = unity) onto the GainNode value. */
export function gainToLinear(value) {
    const v = Math.max(0, Math.min(200, Number(value) ?? 100));
    return v / 100;
}

/** Below these, the raw microphone is not saying anything and the output is not carrying it. */
const RAW_AUDIBLE = 0.02;
const OUT_AUDIBLE = 0.002;
/** With no gate, a level at the gate's input that must be heard at its output. */
const PASSES_UNGATED = 0.004;
/** At the gate's input, this is nothing at all. */
const NOTHING = 0.0005;
/** How many of a window's readings must have deserved to pass before silence is a fault. */
const LOUD_READINGS = 3;

/**
 * Is the chain carrying the microphone, or has it died?
 *
 * "Loud microphone, silent output" used to be the whole test, and A CLOSED GATE LOOKS
 * EXACTLY LIKE THAT. Somebody with a fan and a well-set gate who joined muted, unmuted, and
 * said nothing for a second had the chain pulled out from under them: the gate,
 * the input gain and the shaping all gone, the fan sent raw, and Settings still showing
 * every one of them on. It read as the gate cancelling the noise suppression.
 *
 * So silence is judged against what the GATE was handed. If that was loud enough to pass and
 * nothing came out, the graph is dead. If it was not, silence is the right answer and proves
 * nothing either way.
 *
 * @param {object}   m
 * @param {number}   m.raw        loudest raw reading in the window, on the RMS x4 meter
 * @param {number}   m.out        loudest reading of the chain's output, on the same meter
 * @param {number[]} m.judged     readLevel() at each sample: the peak at the gate's input
 * @param {number|null} m.gateLevel  the gate's threshold as a linear peak, null when it is off
 * @param {boolean}  m.denoising  whether the voice is going through the denoiser
 * @param {number}   m.gain       the input gain, linear
 * @returns {'quiet'|'alive'|'dead'|'unsure'}
 */
export function chainVerdict({ raw, out, judged = [], gateLevel = null, denoising = false, gain = 1 }) {
    if (raw < RAW_AUDIBLE) return 'quiet';
    if (out >= OUT_AUDIBLE) return 'alive';
    // Several readings and not one: the two meters do not see quite the same instant, so a
    // single key press can land in one and miss the other.
    const bar = gateLevel ?? PASSES_UNGATED;
    if (judged.filter((level) => level >= bar).length >= LOUD_READINGS) return 'dead';
    // Nothing is even reaching the gate. A denoiser that removed a fan, or a gain slider at
    // zero, does that honestly; otherwise the graph is broken further up. (A denoiser that
    // has itself died is noticed by its heartbeat, in denoiser.js.)
    if (!denoising && gain >= 0.05 && judged.every((level) => level < NOTHING)) return 'dead';
    return 'unsure';
}

/**
 * The compressor, in one place so the live graph and the calibration probe below cannot
 * drift apart.
 *
 * These numbers are MEASURED, and the obvious first guess was wrong. What matters is the
 * DIFFERENCE in gain reduction between quiet and loud speech; a compressor that pulls both
 * down equally just makes everyone quieter. Measured against quiet / normal / loud tones:
 *   threshold -24, ratio 4, knee 30  ->  only ~3 dB apart: useless
 *   threshold -30, ratio 6, knee 20  ->  ~15 dB apart: real
 * The wide knee was the trap — knee 30 starts compressing at -39 dB, below all speech, so
 * it compressed everything and evened out nothing.
 */
export const COMPRESSOR = Object.freeze({
    threshold: -30,
    knee: 20,
    ratio: 6,
    attack: 0.003,
    release: 0.25,
});

/** The amplitude taken to be ordinary speech, and the level the trim holds at unity. */
export const REFERENCE_AMPLITUDE = 0.25;

/**
 * What the trim falls back to when the engine cannot be measured.
 *
 * Chrome's DynamicsCompressorNode applies its own internal makeup gain, which is not in the
 * spec and not documented anywhere useful — so the shaped chain comes out HOTTER than the
 * plain one unless something takes it back off. That is the opposite of the point, and
 * actively worse, since a hotter signal drives a leaky monitoring path harder.
 *
 * The web app this is ported from hardcodes 0.37 for this. That number is right for the
 * Chrome it was measured on and wrong here: on Chrome 148 it lands ordinary speech about
 * 5 dB BELOW where it started, which is the "turning it on made me quiet" complaint that
 * feature has already had to fix twice. A number that depends on an undocumented internal
 * of one browser version has no business being a constant, so it is measured instead — see
 * measureCompressorTrim. This value is only the starting point, and what is used if the
 * measurement is unavailable.
 */
export const FALLBACK_COMPRESSOR_TRIM = 0.647;

/** Memoised: the makeup gain is a property of the engine, not of any one microphone. */
let measuredTrim = null;

/**
 * Measure how much the compressor lifts ordinary speech, so the trim can put it back.
 *
 * Renders half a second of a 500 Hz tone at REFERENCE_AMPLITUDE through the same nodes the
 * live graph uses, and reads the peak once the envelope has settled. An OfflineAudioContext
 * renders far faster than realtime — about 2 ms — and gives the same answer as measuring
 * the live graph by hand, which is what makes this worth doing at all.
 *
 * @returns {Promise<number>} the trim to apply, or the fallback if nothing can be measured.
 */
export async function measureCompressorTrim(Offline = globalThis.OfflineAudioContext) {
    if (measuredTrim !== null) return measuredTrim;
    try {
        const rate = 48000;
        const frames = Math.floor(rate * 0.5);
        const offline = new Offline(1, frames, rate);

        const osc = offline.createOscillator();
        osc.frequency.value = 500;
        const amp = offline.createGain();
        amp.gain.value = REFERENCE_AMPLITUDE;
        const highpass = offline.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 85;
        const compressor = offline.createDynamicsCompressor();
        for (const [name, value] of Object.entries(COMPRESSOR)) compressor[name].value = value;

        osc.connect(amp).connect(highpass).connect(compressor).connect(offline.destination);
        osc.start();

        const data = (await offline.startRendering()).getChannelData(0);
        // The last fifth of a second only: the first moments are the attack, not the
        // steady state the trim is meant to correct.
        let peak = 0;
        for (let i = frames - Math.floor(rate * 0.2); i < frames; i += 1) {
            const magnitude = Math.abs(data[i]);
            if (magnitude > peak) peak = magnitude;
        }
        if (!(peak > 0)) return FALLBACK_COMPRESSOR_TRIM;

        // Clamped, because a wild reading would be worse than the fallback: this multiplies
        // somebody's voice, and there is no upper bound on what a broken probe could say.
        measuredTrim = Math.max(0.1, Math.min(2, REFERENCE_AMPLITUDE / peak));
        return measuredTrim;
    } catch {
        return FALLBACK_COMPRESSOR_TRIM;
    }
}

/**
 * Build the chain around a microphone stream.
 *
 * Returns the processed TRACK to produce, plus live controls. If anything fails — no
 * AudioWorklet, a refused context — the raw track is returned and the controls become
 * no-ops: a broken enhancement must never cost the voice itself.
 */
export async function createMicChain(context, micStream, {
    workletUrl,
    gain = 1,
    gateEnabled = false,
    gateThresholdDb = -40,
    optimize = false,
    denoise = false,
    onTelemetry = () => {},
    onDenoiserUnavailable = () => {},
    log = () => {},
    makeDenoiser = createDenoiser,
} = {}) {
    const [rawTrack] = micStream.getAudioTracks();
    const fallback = {
        track: rawTrack,
        processed: false,
        optimized: false,
        setGain() {}, setGate() {}, setThresholdDb() {}, setOptimize() {}, setDenoise() {},
        denoiser: { status: denoise ? 'unavailable' : 'off' },
        denoiserSettled: Promise.resolve(),
        // Null rather than 0: "no reading" and "silence" are different answers, and the
        // caller meters the raw track itself when there is no chain to ask.
        readLevel() { return null; },
        stop() {},
    };
    if (!context || !rawTrack) return fallback;

    try {
        await context.audioWorklet.addModule(workletUrl);

        const source = context.createMediaStreamSource(micStream);
        const gainNode = context.createGain();
        gainNode.gain.value = Math.max(0, Math.min(2, gain));

        const gate = new AudioWorkletNode(context, 'weave-noise-gate', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
            // channelCount + 'explicit' make the GRAPH do the downmix, before the
            // processor sees anything. Without them channelCountMode defaults to 'max',
            // which makes the node's input follow the source: a stereo capture device fed
            // process() two input channels against the one output pinned above, the write
            // to output[1] threw, and Chromium responds to a throw inside process() by
            // never calling it again — a producer track of pure silence, with every API
            // reporting success. Letting Web Audio mix is better than mixing by hand:
            // no channel arithmetic here, and it is correct for 3+ channel devices too.
            //
            // Mono is the right target and not a limitation: a microphone is one sound
            // source, and stereo capture would double the Opus bitrate to encode a phase
            // difference nobody wants in a voice mix.
            channelCount: 1,
            channelCountMode: 'explicit',
            channelInterpretation: 'speakers',
        });
        gate.parameters.get('enabled').value = gateEnabled ? 1 : 0;
        gate.parameters.get('thresholdDb').value = gateThresholdDb;
        gate.port.onmessage = (event) => onTelemetry(event.data);

        const destination = context.createMediaStreamDestination();
        source.connect(gainNode);

        // The optional shaping stage, built on first use and then kept. Lazily, so somebody
        // who never turns it on has exactly the graph they always had; kept, so toggling it
        // twice does not churn nodes underneath a live conversation.
        let shaping = null;
        function buildShaping() {
            // ~85 Hz highpass: desk thumps, handling noise and mains hum all sit below
            // speech, and otherwise burn Opus bitrate on content nobody wants to hear.
            const highpass = context.createBiquadFilter();
            highpass.type = 'highpass';
            highpass.frequency.value = 85;

            // 6:1 above -30 dB, so one loud talker cannot blast the channel. See COMPRESSOR.
            const compressor = context.createDynamicsCompressor();
            for (const [name, value] of Object.entries(COMPRESSOR)) compressor[name].value = value;

            // Starts at the fallback and is corrected within a few milliseconds by a
            // measurement of THIS engine — see measureCompressorTrim for why a constant is
            // not good enough. Ramped rather than stepped, on the chance somebody is
            // already talking when the answer arrives.
            const trim = context.createGain();
            trim.gain.value = FALLBACK_COMPRESSOR_TRIM;
            measureCompressorTrim().then((value) => {
                trim.gain.setTargetAtTime(value, context.currentTime, 0.05);
            }).catch(() => { /* the fallback is already in place */ });

            highpass.connect(compressor).connect(trim);
            return { highpass, compressor, trim };
        }

        /**
         * Point the input gain at the gate, through the shaping stage or around it.
         *
         * Measured end to end through the real worklet at 500 Hz on Chrome 148, shaped
         * against plain, with the trim calibrated. By input amplitude:
         *   0.02  +6.0 dB   0.05  +5.7   0.15  +2.8   0.25  0.0   0.5  -4.9   0.9  -9.1
         * Fifteen decibels between a whisper and a shout, which is the entire point, and
         * ordinary speech landing exactly where it went in, which is the constraint — the
         * two previous attempts at this feature elsewhere both failed on the second half.
         * Off, the graph is the original two nodes exactly.
         */
        // THE METER TAP. Deliberately on whichever node feeds the gate, so it reads the
        // exact signal the gate judges — after the input gain, and after the shaping when
        // that is on. Upstream of the cut rather than downstream, so the bar keeps showing
        // the live microphone while the gate is closed and the gate can be seen to reopen.
        const meter = context.createAnalyser();
        meter.fftSize = 1024;
        const meterBuffer = new Float32Array(meter.fftSize);

        let shaped = false;
        function wire(on) {
            if (on && !shaping) shaping = buildShaping();
            // disconnect() drops ALL of a node's outputs, the meter tap included, so every
            // branch below has to reattach it.
            try { gainNode.disconnect(); } catch { /* nothing attached yet */ }
            if (shaping) { try { shaping.trim.disconnect(); } catch { /* idem */ } }
            if (on) {
                gainNode.connect(shaping.highpass);
                shaping.trim.connect(gate);
                shaping.trim.connect(meter);
            } else {
                gainNode.connect(gate);
                gainNode.connect(meter);
            }
            shaped = on;
        }
        wire(Boolean(optimize));
        gate.connect(destination);

        const [track] = destination.stream.getAudioTracks();
        if (!track) return fallback;

        // THE DENOISER, spliced in between the source and the input gain once it is known to
        // be running and out again if it stops — denoiser.js decides when. While it is only
        // being tried it hangs off the source beside the live path, pulled through a silent
        // gain because an engine need not run a node that leads nowhere.
        let denoiser = null;
        let denoiserProbe = null;
        let denoising = false;
        function routeThroughDenoiser(on) {
            if (on === denoising) return;
            denoising = on;
            if (on) {
                source.disconnect(gainNode);
                denoiser.node.connect(gainNode);
            } else {
                denoiser.node.disconnect(gainNode);
                source.connect(gainNode);
            }
        }
        function setDenoise(enabled) {
            const on = Boolean(enabled);
            if (on === Boolean(denoiser)) return;
            if (on) {
                denoiser = makeDenoiser(context, {
                    log,
                    attach(node) {
                        denoiserProbe = context.createGain();
                        denoiserProbe.gain.value = 0;
                        source.connect(node);
                        node.connect(denoiserProbe);
                        denoiserProbe.connect(destination);
                    },
                    onLive: routeThroughDenoiser,
                    onUnavailable: onDenoiserUnavailable,
                });
                return;
            }
            // Off also stops it, so nobody pays for a network they are not using.
            routeThroughDenoiser(false);
            if (denoiser.node) { try { source.disconnect(denoiser.node); } catch { /* never attached */ } }
            denoiser.stop();
            try { denoiserProbe?.disconnect(); } catch { /* idem */ }
            denoiser = null;
            denoiserProbe = null;
        }
        setDenoise(denoise);
        console.warn('[weave] mic chain active (gate wired, telemetry on)');

        return {
            track,
            processed: true,
            get optimized() { return shaped; },
            /** What became of the strong suppression: off, starting, on or unavailable. */
            get denoiser() { return { status: denoiser?.status ?? 'off' }; },
            /** Resolves once the denoiser is running, or is known not to be going to. */
            get denoiserSettled() { return denoiser?.settled ?? Promise.resolve(); },
            setDenoise,
            /**
             * The level the gate is judging, right now, as a linear peak 0–1.
             *
             * PEAK, not RMS, because that is what the gate's own envelope follows. The two
             * differ by about 5 dB on steady noise and 12 on speech, which is exactly how
             * a meter and a threshold end up disagreeing about the same sound.
             */
            readLevel() {
                meter.getFloatTimeDomainData(meterBuffer);
                let peak = 0;
                for (const sample of meterBuffer) {
                    const magnitude = sample < 0 ? -sample : sample;
                    if (magnitude > peak) peak = magnitude;
                }
                return peak;
            },
            setGain(linear) {
                // A short ramp: a gain step lands as a click without one.
                gainNode.gain.setTargetAtTime(Math.max(0, Math.min(2, linear)), context.currentTime, 0.03);
            },
            setGate(enabled) {
                gate.parameters.get('enabled').value = enabled ? 1 : 0;
            },
            setThresholdDb(db) {
                gate.parameters.get('thresholdDb').value = Math.max(-100, Math.min(0, db));
            },
            setOptimize(enabled) {
                const on = Boolean(enabled);
                if (on !== shaped) wire(on);
            },
            stop() {
                setDenoise(false);
                try { source.disconnect(); } catch { /* closing */ }
                try { gainNode.disconnect(); } catch { /* closing */ }
                try { shaping?.highpass.disconnect(); } catch { /* closing */ }
                try { shaping?.compressor.disconnect(); } catch { /* closing */ }
                try { shaping?.trim.disconnect(); } catch { /* closing */ }
                try { meter.disconnect(); } catch { /* closing */ }
                try { gate.disconnect(); } catch { /* closing */ }
                try { gate.port.onmessage = null; } catch { /* closing */ }
            },
        };
    } catch (err) {
        // Falling back is correct; falling back SILENTLY cost a debugging session. One
        // line names the reason the enhancement is off.
        console.warn('[weave] mic chain fell back to the raw track:', err?.message ?? err);
        return fallback;
    }
}
