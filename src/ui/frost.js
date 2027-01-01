// Frost: ice that creeps in from the edges of the window while nobody is there, and melts
// the moment they come back.
//
// A skin asks for it (`effects: ["frost"]`). It starts after three minutes with nobody at the
// machine and takes five more to finish, so it is found rather than watched. It stays near
// the edges, because a window left open on a second monitor is still being read.
//
// It costs nothing to speak of. The whole pattern is worked out once, as short strokes each
// with the moment it freezes, and each tick draws only the strokes that are new; there is no
// animation frame anywhere. Melting is one CSS transition. The canvas takes no clicks and is
// gone when the ice is.

export const FROST_AFTER_MS = 3 * 60_000;
export const FROST_GROWS_MS = 5 * 60_000;
const MELT_MS = 1400;
const DEEPEST = 0.17;      // of the window's shorter side: how far in the longest fern reaches

/** How much of the frost there is after being idle this long, 0..1. Quick at first. */
export function frostAt(idleMs) {
    const k = Math.max(0, Math.min(1, (idleMs - FROST_AFTER_MS) / FROST_GROWS_MS));
    return 1 - (1 - k) ** 1.6;
}

/**
 * The pattern for a window: ferns rooted along its edges, as strokes { x1, y1, x2, y2, w, a, t }
 * in the order they freeze. `t` is when, 0..1. Pure.
 */
export function frostPattern(w, h, random = Math.random) {
    const out = [];
    const short = Math.min(w, h);
    const deep = short * DEEPEST;
    // A bigger window gets bigger ferns, not ferns of more and more pieces.
    const scale = Math.max(1, short / 520);

    // A plume: a stem that curls as it grows, feathered on both sides with barbs that lean
    // the way it is going, and on a big one, barbs on the barbs.
    const plume = (x, y, angle, length, curl, t0, t1, level) => {
        const step = (level === 0 ? 3.4 : 2.8) * scale;
        const steps = Math.max(2, Math.round(length / step));
        const lean = 0.62 + random() * 0.3;
        for (let i = 0; i < steps; i += 1) {
            const k = i / steps;
            angle += curl * step / length + (random() - 0.5) * 0.05;
            const nx = x + Math.cos(angle) * step;
            const ny = y + Math.sin(angle) * step;
            const t = t0 + (t1 - t0) * k;
            out.push({ x1: x, y1: y, x2: nx, y2: ny, w: (level === 0 ? 1.1 : 0.55) * (1 - k * 0.6), t, a: level === 0 ? 0.5 : 0.26 });
            x = nx;
            y = ny;
            if (level === 2 || (level === 1 && length < 13 * scale)) continue;
            // Widest a third of the way along, like a feather.
            const wide = Math.sin(Math.PI * Math.min(1, 0.12 + k * 0.9)) ** 0.8;
            for (const side of [-1, 1]) {
                if (random() < 0.22) continue;
                const long = length * (level === 0 ? 0.3 : 0.26) * wide * (0.5 + random() * 0.6);
                if (long < 3 * scale) continue;
                plume(x, y, angle + side * lean, long, side * -0.45, t, Math.min(1, t + (t1 - t0) * 0.3), level + 1);
            }
        }
    };

    const around = 2 * (w + h);
    /** A place on the edge: where it is, which way is in, and how near a corner (0 in it). */
    const edge = (at) => {
        const d = ((at % around) + around) % around;
        let x; let y; let inward;
        if (d < w) { x = d; y = 0; inward = Math.PI / 2; }
        else if (d < w + h) { x = w; y = d - w; inward = Math.PI; }
        else if (d < w * 2 + h) { x = w * 2 + h - d; y = h; inward = -Math.PI / 2; }
        else { x = 0; y = around - d; inward = 0; }
        const corner = Math.min(1, Math.hypot(Math.min(x, w - x), Math.min(y, h - y)) / (short * 0.55));
        return { x, y, inward, corner };
    };

    // Cold gathers in the corners, so that is where it starts and where it gets furthest.
    const roots = Math.min(190, Math.round(around / 22));
    for (let i = 0; i < roots; i += 1) {
        const { x, y, inward, corner } = edge(((i + random()) / roots) * around);
        const length = deep * (0.22 + 0.78 * random() ** 1.7) * (1.45 - 0.85 * corner);
        const from = 0.5 * corner * (0.35 + 0.65 * random());
        const side = random() < 0.5 ? -1 : 1;
        plume(x, y, inward + side * (0.3 + random() * 0.95), length, side * -(0.5 + random() * 1.3), from, Math.min(0.95, from + 0.35 + 0.4 * random()), 0);
    }
    // And rime along the edge itself: needles too small to see one by one.
    const needles = Math.min(14000, Math.round(around * 3));
    for (let i = 0; i < needles; i += 1) {
        const { x, y, inward, corner } = edge(random() * around);
        const lumpy = 0.6 + 0.4 * Math.sin(x * 0.021 + 1.3) * Math.sin(y * 0.027 + 0.4) + 0.3 * Math.sin((x + y) * 0.07);
        const off = -Math.log(1 - random() * 0.98) * short * 0.02 * (1.7 - corner) * Math.max(0.15, lumpy);
        const a = random() * Math.PI;
        const l = 1.5 + random() * 4;
        const px = x + Math.cos(inward) * off;
        const py = y + Math.sin(inward) * off;
        out.push({ x1: px, y1: py, x2: px + Math.cos(a) * l, y2: py + Math.sin(a) * l, w: 0.6, t: Math.min(1, 0.45 * corner + off / (short * 0.09) * 0.55 + random() * 0.1), a: 0.3 });
    }
    return out.sort((p, q) => p.t - q.t);
}

/**
 * @param {object} opts
 * @param {() => number|null} opts.idleMs  how long since this person did anything at all, or
 *        null where that cannot be known, which makes it how long since they touched Weave
 * @param {() => boolean|null} opts.wanted  whether the skin asks for it; null to leave
 *        everything exactly as it is, which is for a window nobody can see
 */
export function createFrost({ idleMs = () => null, wanted = () => true, tickMs = 1000, now = () => Date.now(), random = Math.random } = {}) {
    let canvas = null;
    let pattern = [];
    let drawn = 0;
    let size = '';
    let touched = now();
    let away = false;       // there is frost on the window, or about to be

    const melt = (slowly = true) => {
        away = false;
        const old = canvas;
        canvas = null;
        pattern = [];
        drawn = 0;
        if (!old) return;
        if (!slowly) { old.remove(); return; }
        old.style.transition = `opacity ${MELT_MS}ms ease-out`;
        old.style.opacity = '0';
        setTimeout(() => old.remove(), MELT_MS + 100);
    };

    const lay = (w, h) => {
        canvas?.remove();
        canvas = document.createElement('canvas');
        canvas.className = 'frost-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        // Under a snowball, over everything else.
        canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147481000';
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        const ctx = canvas.getContext('2d');
        ctx?.scale(dpr, dpr);
        if (ctx) ctx.lineCap = 'round';
        document.body.append(canvas);
        pattern = frostPattern(w, h, random);
        drawn = 0;
    };

    function tick() {
        if (typeof document === 'undefined' || !document.body) return;
        const want = wanted();
        if (want === null) return;
        if (!want) { if (away) melt(false); return; }
        const idle = idleMs() ?? now() - touched;
        const much = frostAt(idle);
        if (much <= 0) { if (away) melt(); return; }
        away = true;
        const w = window.innerWidth;
        const h = window.innerHeight;
        if (!canvas || size !== `${w}x${h}`) { size = `${w}x${h}`; lay(w, h); }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        // First the bloom of each new stroke, then the strokes: ice is white in the middle.
        let end = drawn;
        while (end < pattern.length && pattern[end].t <= much) end += 1;
        if (end === drawn) return;
        for (const bloom of [true, false]) {
            ctx.strokeStyle = bloom ? 'rgb(175, 199, 214)' : 'rgb(232, 243, 250)';
            for (let i = drawn; i < end; i += 1) {
                const p = pattern[i];
                // Only the stems: a haze round every barb would be a smear.
                if (bloom && p.w < 0.62) continue;
                ctx.globalAlpha = bloom ? 0.06 : p.a;
                ctx.lineWidth = bloom ? 9 : p.w;
                ctx.beginPath();
                ctx.moveTo(p.x1, p.y1);
                ctx.lineTo(p.x2, p.y2);
                ctx.stroke();
            }
        }
        drawn = end;
    }

    // Coming back is noticed at once rather than at the next tick.
    const onTouch = () => { touched = now(); if (away) melt(); };
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'];
    if (typeof window !== 'undefined') for (const e of events) window.addEventListener?.(e, onTouch, { capture: true, passive: true });
    const timer = setInterval(tick, tickMs);
    timer.unref?.();

    return {
        tick,
        destroy() {
            clearInterval(timer);
            if (typeof window !== 'undefined') for (const e of events) window.removeEventListener?.(e, onTouch, { capture: true });
            melt(false);
        },
    };
}
