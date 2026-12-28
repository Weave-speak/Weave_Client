// The denoiser's life outside the audio thread: loading it, deciding when it may be trusted
// with somebody's voice, and noticing when it no longer can be.
//
// IT HAS TO PROVE ITSELF FIRST. On at least one Chromium build a worklet fed by a microphone
// simply never runs, and everything reports success while the track carries silence (see
// verifyChainCarries in voice.js). So this node is fed a copy of the microphone from the
// start, and the voice only moves onto it once a heartbeat says it is really processing. If
// the heartbeats stop, the voice moves back. So no way this can fail — no wasm, a policy that
// forbids it, a worklet that never starts — ends in silence. It does end in a voice with no
// suppression at all, because the browser's is off while this one is wanted; onUnavailable is
// how the owner of the microphone hears that it has to open it again with the browser's on.

/** How long without a heartbeat, in seconds of audio, before the voice is moved back. */
const LOST_AFTER_S = 2;

const WORKLET_URL = new URL('./denoise-worklet.js', import.meta.url);
// The SIMD build, with no plain one behind it: every engine this client targets has had SIMD
// for years, and one without it lands on the ordinary fallback.
const WASM_URL = new URL('../../node_modules/@shiguredo/rnnoise-wasm/dist/rnnoise_simd.wasm', import.meta.url);

async function fetchWasm() {
    const response = await fetch(WASM_URL);
    if (!response.ok) throw new Error(`the denoiser could not be fetched (${response.status})`);
    return response.arrayBuffer();
}

/**
 * @param {BaseAudioContext} context
 * @param {object} deps
 * @param {(live: boolean) => void} deps.onLive  route the voice through `node`, or stop
 * @param {() => void} [deps.onUnavailable]  it cannot run, or has stopped
 * @param {(level: string, message: string) => void} [deps.log]
 * @param {() => Promise<ArrayBuffer>} [deps.loadWasm]  injected for tests
 * @param {(node: AudioNode) => void} deps.attach  feed the node and keep it pulled
 * @returns {{ status: string, node: AudioNode|null, settled: Promise<void>, stop: Function }}
 *   status is 'starting', 'on' or 'unavailable'; settled resolves on leaving 'starting'.
 */
export function createDenoiser(context, {
    attach, onLive, onUnavailable = () => {}, log = () => {}, loadWasm = fetchWasm,
}) {
    let settle;
    let timer = null;
    let lastBeat = 0;
    let stopped = false;
    const self = {
        status: 'starting', node: null,
        settled: new Promise((resolve) => { settle = resolve; }),
        stop() {
            stopped = true;
            clearInterval(timer);
            settle();
            if (!self.node) return;
            self.node.port.onmessage = null;
            // Returning false from process() is what lets the engine collect the node.
            self.node.port.postMessage('stop');
            try { self.node.disconnect(); } catch { /* closing */ }
        },
    };

    function unavailable(message) {
        if (stopped) return;
        const wasLive = self.status === 'on';
        self.status = 'unavailable';
        log('warn', `strong noise suppression is not running: ${message}`);
        if (wasLive) onLive(false);
        settle();
        onUnavailable();
    }

    function beat() {
        lastBeat = context.currentTime;
        if (stopped || self.status === 'on') return;
        self.status = 'on';
        log('info', `strong noise suppression is running, at ${context.sampleRate} Hz`);
        onLive(true);
        settle();
    }

    async function start() {
        const [wasm] = await Promise.all([loadWasm(), context.audioWorklet.addModule(WORKLET_URL)]);
        if (stopped) return;
        const node = new AudioWorkletNode(context, 'weave-denoiser', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
            // Downmixed by the graph, for the reasons given at the gate in chain.js.
            channelCount: 1,
            channelCountMode: 'explicit',
            channelInterpretation: 'speakers',
            processorOptions: { wasm },
        });
        node.port.onmessage = ({ data }) => {
            if (data?.error) unavailable(data.error);
            else if (data?.beat) beat();
        };
        node.onprocessorerror = () => unavailable('its audio processor crashed');
        self.node = node;
        lastBeat = context.currentTime;
        attach(node);

        // Measured on the audio clock, which stops while the context is suspended: a paused
        // graph is not a broken denoiser. Late TWICE running, because a page that was itself
        // frozen for a moment wakes to this timer before the heartbeats waiting behind it,
        // and being wrong here costs a reopened microphone. A node that beats again is
        // trusted again.
        let late = 0;
        timer = setInterval(() => {
            late = context.currentTime - lastBeat > LOST_AFTER_S ? late + 1 : 0;
            if (late === 2 && self.status !== 'unavailable') unavailable('its audio processor stopped responding');
        }, 500);
        timer.unref?.();
    }

    start().catch((err) => unavailable(err?.message ?? String(err)));
    return self;
}
