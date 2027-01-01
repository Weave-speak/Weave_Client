// What the snow globe looks like: the sky and its moon, pines, drifts, and the snowmen.
//
// Everything that keeps still is painted once, to pictures the size of the globe, and painted
// again only when the size or the light changes. What moves over them each frame (flakes,
// powder, northern lights) is small soft pictures stamped many times, which is cheap. Nothing
// here knows who anybody is or what is being said; snow-globe.js does.
//
// The light is the time of day where you are: pale by day, rose at each end of it, and dark
// with northern lights at night. Winter hours, whatever the season outside is doing. The moon
// is the real one, in the phase it is in tonight.
//
// Units: the glass is a ball of radius 1 around (0, 0, 0). x right, y down, z towards you.
// The same file in Weave_Client and the Android app.

export const TAU = Math.PI * 2;
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const mix = (a, b, k) => a + (b - a) * k;
export function seeded(s) {
    return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const rgba = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
export const blend = (a, b, k) => a.map((v, i) => mix(v, b[i], k));
export function picture(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }

// ── the light: what the hour does to it ─────────────────────────────────────

const KEYS = [
    [0, { top: '#081220', low: '#1f3b55', lit: '#88a8bf', shade: '#24415a', far: '#1b3349', tree: '#0c1b28', glow: '#9fc3d8', night: 1 }],
    [6, { top: '#0e1b2c', low: '#2b4460', lit: '#8ba6bc', shade: '#29455e', far: '#22394f', tree: '#0e1e2c', glow: '#a9bfd2', night: 0.8 }],
    [7.8, { top: '#2a4059', low: '#a98f98', lit: '#c3c3cf', shade: '#4a627c', far: '#5b677f', tree: '#1b2d3c', glow: '#f0c4ae', night: 0 }],
    [10, { top: '#3f6783', low: '#94b2c4', lit: '#c9dae4', shade: '#5f86a0', far: '#6a8ca3', tree: '#22394a', glow: '#eef5f8', night: 0 }],
    [14, { top: '#41698a', low: '#97b5c7', lit: '#cbdbe5', shade: '#5f86a0', far: '#6a8ca3', tree: '#22394a', glow: '#f3f5f3', night: 0 }],
    [16.4, { top: '#2b3f5c', low: '#b08c8e', lit: '#c2bccb', shade: '#475d7a', far: '#5b6480', tree: '#1a2a3a', glow: '#f3bd9a', night: 0 }],
    [18.5, { top: '#0d192a', low: '#2c4261', lit: '#8ca5bd', shade: '#28435d', far: '#21374f', tree: '#0d1c2a', glow: '#a9bfd2', night: 0.8 }],
    [24, { top: '#081220', low: '#1f3b55', lit: '#88a8bf', shade: '#24415a', far: '#1b3349', tree: '#0c1b28', glow: '#9fc3d8', night: 1 }],
];
export function lightAt(hour) {
    const h = ((hour % 24) + 24) % 24;
    let i = 0;
    while (KEYS[i + 1][0] < h) i += 1;
    const [h0, a] = KEYS[i];
    const [h1, b] = KEYS[i + 1];
    const k = (h - h0) / (h1 - h0);
    const out = {};
    for (const key of Object.keys(a)) out[key] = key === 'night' ? mix(a.night, b.night, k) : blend(hex(a[key]), hex(b[key]), k);
    return out;
}

// ── sprites ─────────────────────────────────────────────────────────────────

const soft = (() => { let c; return () => {
    if (c) return c;
    c = picture(64, 64); const x = c.getContext('2d'); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,.75)'); g.addColorStop(0.7, 'rgba(255,255,255,.16)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64); return c;
}; })();
export const haze = (() => { let c; return () => {
    if (c) return c;
    c = picture(128, 128); const x = c.getContext('2d'); const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (let i = 0; i <= 8; i += 1) g.addColorStop(i / 8, `rgba(220,234,243,${(0.5 * (1 + Math.cos(Math.PI * i / 8))) ** 1.5})`);
    x.fillStyle = g; x.fillRect(0, 0, 128, 128); return c;
}; })();
const curtain = (() => { let c; return () => {
    if (c) return c;
    c = picture(1, 64); const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, 'rgba(120,96,190,0)'); g.addColorStop(0.35, 'rgba(112,118,196,.35)'); g.addColorStop(0.72, 'rgba(84,200,170,.75)'); g.addColorStop(0.93, 'rgba(150,240,200,1)'); g.addColorStop(1, 'rgba(120,230,190,0)');
    x.fillStyle = g; x.fillRect(0, 0, 1, 64); return c;
}; })();

/** Northern lights, painted small and stretched, which is also what softens them. */
export function aurora(ctx, box, t, strength, store) {
    if (strength <= 0.01) return;
    const c = store.aurora ??= picture(150, 64);
    const a = c.getContext('2d');
    a.globalCompositeOperation = 'source-over'; a.clearRect(0, 0, 150, 64); a.globalCompositeOperation = 'lighter';
    for (let b = 0; b < 3; b += 1) {
        for (let i = 0; i < 150; i += 1) {
            const u = i / 150;
            const q = u * 5 + b * 2.1;
            const base = 40 - b * 9 + 8 * Math.sin(q * 1.1 + t * 0.11 + b) + 4 * Math.sin(q * 2.7 - t * 0.17);
            const ray = 0.55 + 0.45 * Math.sin(q * 9 + 3 * Math.sin(q * 2 + t * 0.2) + t * 0.5);
            const patch = clamp(0.5 + 0.75 * Math.sin(q * 1.3 - t * 0.13 + b * 1.7));
            const tall = 20 + 16 * ray;
            a.globalAlpha = patch * (0.3 + 0.5 * ray) * [0.62, 0.42, 0.3][b] * Math.sin(Math.PI * u) ** 0.5;
            a.drawImage(curtain(), i, base - tall, 1, tall);
        }
    }
    ctx.save(); ctx.globalAlpha *= strength; ctx.globalCompositeOperation = 'lighter'; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(c, box.x, box.y, box.w, box.h); ctx.restore();
}

// ── the moon ────────────────────────────────────────────────────────────────

/**
 * Where the moon is in its month, 0..1: 0 new, a quarter at first quarter, a half at full.
 * From the sun's and the moon's places in the sky, with the largest few of the corrections
 * in Meeus, "Astronomical Algorithms": right to within an hour or so, which nobody can see.
 */
export function moonPhase(date = new Date()) {
    const T = (date.getTime() / 86_400_000 + 2_440_587.5 - 2_451_545) / 36_525;
    const rad = Math.PI / 180;
    const D = 297.8501921 + 445267.1114034 * T;        // the moon's distance round from the sun
    const M = (357.5291092 + 35999.0502909 * T) * rad;  // where the earth is in its orbit
    const m = (134.9633964 + 477198.8675055 * T) * rad; // and the moon in its own
    const F = (93.272095 + 483202.0175233 * T) * rad;
    const d = D * rad;
    const moon = 6.289 * Math.sin(m) + 1.274 * Math.sin(2 * d - m) + 0.658 * Math.sin(2 * d)
        + 0.214 * Math.sin(2 * m) - 0.186 * Math.sin(M) - 0.114 * Math.sin(2 * F);
    const sun = 1.915 * Math.sin(M) + 0.02 * Math.sin(2 * M);
    return ((((D + moon - sun) % 360) + 360) % 360) / 360;
}

/** How much of its face is lit, 0..1. */
export const moonLit = (phase) => (1 - Math.cos(phase * TAU)) / 2;

/** The moon at (x, y), as the northern half of the world sees it: growing from the right. */
export function drawMoon(ctx, x, y, r, L, phase) {
    const lit = moonLit(phase);
    const seen = 0.25 + 0.75 * L.night;   // a day moon is a pale thing
    const white = blend(L.glow, [255, 255, 255], 0.55);
    let g = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * (4 + 3 * lit));
    g.addColorStop(0, rgba(L.glow, 0.46 * seen * (0.15 + 0.85 * lit))); g.addColorStop(0.3, rgba(L.glow, 0.15 * seen * lit)); g.addColorStop(1, rgba(L.glow, 0));
    ctx.fillStyle = g; ctx.fillRect(-1, -1, 2, 2);

    ctx.save(); ctx.translate(x, y); ctx.scale(r, r); ctx.rotate(-0.32);
    // The rest of it, lit only by the earth.
    ctx.fillStyle = rgba(blend(L.top, L.glow, 0.24), 0.55 * seen); ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill();
    // The lit part: half its edge, and back along the line where the sun is rising on it.
    const grows = phase < 0.5;
    const across = Math.cos(phase * TAU) * (grows ? 1 : -1);
    ctx.beginPath();
    for (let i = 0; i <= 40; i += 1) { const a = -Math.PI / 2 + Math.PI * i / 40; ctx.lineTo(Math.cos(a) * (grows ? 1 : -1), Math.sin(a)); }
    for (let i = 40; i >= 0; i -= 1) { const a = -Math.PI / 2 + Math.PI * i / 40; ctx.lineTo(Math.cos(a) * across, Math.sin(a)); }
    ctx.closePath();
    ctx.fillStyle = rgba(white, 0.95 * seen); ctx.fill(); ctx.clip();
    // Its seas, where they really are, more or less.
    for (const [mx, my, mr, a] of [[-0.34, -0.38, 0.34, 0.3], [0.16, -0.36, 0.22, 0.3], [0.36, -0.08, 0.24, 0.32], [0.62, -0.3, 0.13, 0.3], [-0.58, 0.04, 0.34, 0.24], [-0.26, 0.38, 0.22, 0.2], [0.62, 0.14, 0.17, 0.22]]) {
        g = ctx.createRadialGradient(mx, my, 0, mx, my, mr); g.addColorStop(0, rgba(blend(L.shade, L.glow, 0.25), a * 1.5 * seen)); g.addColorStop(0.6, rgba(blend(L.shade, L.glow, 0.25), a * seen)); g.addColorStop(1, rgba(L.shade, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(mx, my, mr, 0, TAU); ctx.fill();
    }
    ctx.restore();
}

// ── landscape ───────────────────────────────────────────────────────────────

function spruce(ctx, x, y, h, rnd, { dark, lit, snow = 1, fog = null, fogK = 0 }) {
    const body = fog ? blend(dark, fog, fogK) : dark;
    const white = fog ? blend(lit, fog, fogK) : lit;
    const n = Math.round(clamp(h * 34, 9, 20));
    const lean = (rnd() - 0.5) * h * 0.03;
    ctx.fillStyle = rgba(blend(body, [0, 0, 0], 0.25)); ctx.fillRect(x - h * 0.012, y - h * 0.1, h * 0.024, h * 0.12);
    for (let i = 0; i < n; i += 1) {
        const k = i / (n - 1);
        const yy = y - h * (1 - k * 0.9);
        const cx = x + lean * (1 - k);
        const tone = rgba(blend(body, white, 0.03 + rnd() * 0.09));
        for (const side of rnd() < 0.5 ? [-1, 1] : [1, -1]) {
            const half = h * (0.018 + 0.235 * k ** 0.85) * (0.74 + rnd() * 0.42);
            const drop = h * (0.045 + 0.05 * k) * (0.8 + rnd() * 0.5);
            const tipx = cx + side * half; const tipy = yy + drop;
            ctx.fillStyle = tone;
            ctx.beginPath(); ctx.moveTo(cx - side * h * 0.01, yy - h * 0.035);
            ctx.quadraticCurveTo(cx + side * half * 0.5, yy + drop * 0.1, tipx, tipy);
            // The needles hang, so the underside is ragged.
            for (let j = 1; j <= 5; j += 1) { const q = 1 - j / 5.5; ctx.lineTo(cx + side * half * (q + 0.05), yy + drop * q + h * 0.022); ctx.lineTo(cx + side * half * q, yy + drop * q + h * (0.034 + rnd() * 0.022)); }
            ctx.lineTo(cx, yy + h * 0.05); ctx.fill();
            if (rnd() < 0.86 * snow) {
                const from = 0.1 + rnd() * 0.25; const thick = h * (0.01 + 0.013 * rnd());
                ctx.fillStyle = rgba(side < 0 ? white : blend(white, body, 0.34), 0.92);
                const at = (q) => [cx + side * half * q, yy - h * 0.03 * (1 - q) + (drop * 1.02) * q ** 1.5];
                ctx.beginPath(); ctx.moveTo(...at(from));
                for (let q = from; q <= 0.97; q += 0.16) { const p = at(q); ctx.lineTo(p[0], p[1] - thick * Math.sin(Math.PI * (q - from) / (1 - from)) - thick * 0.25); }
                ctx.lineTo(...at(0.99)); ctx.quadraticCurveTo(...at(0.6), ...at(from)); ctx.fill();
            }
        }
    }
}

const ridge = (s, a) => (x) => { let y = 0; for (let o = 1, i = 0; i < 6; i += 1, o *= 2.03) y += Math.abs(Math.sin(x * o * 1.3 + s * (i + 1) * 1.7)) * a / o ** 0.95; return y; };

export function sky(ctx, L, rnd) {
    const g = ctx.createLinearGradient(0, -1.1, 0, 0.45);
    g.addColorStop(0, rgba(L.top)); g.addColorStop(0.6, rgba(blend(L.top, L.low, 0.55))); g.addColorStop(1, rgba(L.low));
    ctx.fillStyle = g; ctx.fillRect(-1.2, -1.2, 2.4, 2.4);
    if (L.night > 0) for (let i = 0; i < 90; i += 1) {
        ctx.fillStyle = `rgba(226,238,247,${L.night * (0.15 + rnd() ** 3 * 0.75)})`;
        ctx.beginPath(); ctx.arc(rnd() * 2 - 1, -1.05 + rnd() * 1.15, 0.0018 + rnd() ** 4 * 0.0045, 0, TAU); ctx.fill();
    }
    const s = ctx.createRadialGradient(-0.42, 0.16, 0, -0.42, 0.16, 0.95);
    s.addColorStop(0, rgba(L.glow, 0.42 - L.night * 0.22)); s.addColorStop(1, rgba(L.glow, 0));
    ctx.fillStyle = s; ctx.fillRect(-1.2, -1.2, 2.4, 2.4);
}

export function land(ctx, L, rnd) {
    const W = 1.1;
    const px = ctx.getTransform().a;
    for (const [s, a, base, k] of [[3.1, 0.3, 0.3, 0.62], [5.7, 0.2, 0.36, 0.34]]) {
        ctx.filter = `blur(${px * 0.0032 * (1 + k)}px)`;
        const f = ridge(s, a); const top = (x) => base - f(x * 0.95 + s) * 0.72;
        const rock = blend(L.far, L.low, k);
        ctx.beginPath(); ctx.moveTo(-W, 1);
        for (let x = -W; x <= W; x += 0.008) ctx.lineTo(x, top(x));
        ctx.lineTo(W, 1); ctx.fillStyle = rgba(rock); ctx.fill();
        // Snow on the faces towards the light.
        ctx.save(); ctx.clip(); ctx.lineWidth = 0.004;
        for (let x = -W; x <= W; x += 0.006) {
            const y = top(x); const slope = top(x + 0.02) - top(x - 0.02);
            const on = clamp(0.5 - slope * 14);
            ctx.strokeStyle = rgba(blend(L.lit, L.low, k * 0.8), 0.04 + on * 0.3);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.012 - slope * 0.3, y + 0.02 + rnd() ** 2 * 0.15 * (0.3 + on)); ctx.stroke();
        }
        ctx.restore();
    }
    const veil = (y0, y1, a) => { const g = ctx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, rgba(L.low, 0)); g.addColorStop(1, rgba(L.low, a)); ctx.fillStyle = g; ctx.fillRect(-W, y0, W * 2, 1 - y0); };
    ctx.filter = 'none';
    veil(0.02, 0.4, 0.8);
    for (const [y, h, step, fog] of [[0.41, 0.15, 0.036, 0.6], [0.44, 0.23, 0.062, 0.36]]) {
        for (let x = -W; x < W; x += step * (0.6 + rnd() * 0.9) / 1.3) spruce(ctx, x, y + rnd() * 0.02, h * (0.65 + rnd() * 0.6), rnd, { dark: L.tree, lit: L.lit, snow: 0.7, fog: L.low, fogK: fog });
        veil(y - 0.14, y + 0.03, 0.56);
    }
    // The drifts, far to near, each with a lit crest falling away into blue shade.
    const drifts = [[0.42, 0.030, 1.9, 0.4], [0.5, 0.034, 1.5, 2.2], [0.63, 0.03, 1.2, 4.4], [0.8, 0.03, 1.0, 5.9]];
    drifts.forEach(([y, a, fq, ph], i) => {
        const top = (x) => y + a * Math.sin(x * fq * 1.6 + ph) + a * 0.4 * Math.sin(x * fq * 4.1 + ph * 2);
        ctx.beginPath(); ctx.moveTo(-W, 1.2); for (let x = -W; x <= W; x += 0.02) ctx.lineTo(x, top(x)); ctx.lineTo(W, 1.2);
        const g = ctx.createLinearGradient(0, y - a, 0, y + 0.3);
        g.addColorStop(0, rgba(blend(L.lit, L.low, 0.3 - i * 0.1))); g.addColorStop(0.3, rgba(blend(L.lit, L.shade, 0.4))); g.addColorStop(1, rgba(blend(L.lit, L.shade, 0.86)));
        ctx.fillStyle = g; ctx.fill();
        if (i === 1) for (const q of [-0.9, -0.74, 0.7, 0.87]) spruce(ctx, q * 0.94, 0.55 + rnd() * 0.03, 0.5 + rnd() * 0.24, rnd, { dark: L.tree, lit: L.lit, snow: 1, fog: L.low, fogK: 0.08 });
    });
    for (let i = 0; i < 420; i += 1) {
        ctx.fillStyle = rgba(blend(L.lit, [255, 255, 255], 0.5), 0.08 + rnd() * 0.26);
        ctx.beginPath(); ctx.arc(rnd() * 2 - 1, 0.5 + rnd() * 0.5, 0.0012 + rnd() * 0.002, 0, TAU); ctx.fill();
    }
}

// ── a snowman, as somebody would really have rolled it ──────────────────────

export const MAN = { w: 1.3, h: 1.36, foot: 1.2 };
/** One snowman, carrying a lantern in `hue`, as a picture `px` to the height of 1. */
export function snowman(px, hue, L) {
    const c = picture(px * MAN.w, px * MAN.h); const x = c.getContext('2d');
    const rnd = seeded(Math.round(hue * 97) + 5);
    x.scale(px, px); x.translate(MAN.w / 2, MAN.foot); x.lineCap = x.lineJoin = 'round';
    const white = blend(L.lit, L.shade, 0.5);
    const shade = blend(L.shade, L.top, 0.35);
    // What it throws on the snow, away from the light.
    x.save(); x.scale(1, 0.24); let g = x.createRadialGradient(0.1, 0, 0.1, 0.16, 0, 0.44); g.addColorStop(0, rgba(blend(L.shade, L.top, 0.6), 0.7)); g.addColorStop(1, rgba(L.shade, 0)); x.fillStyle = g; x.fillRect(-0.6, -0.6, 1.3, 1.2); x.restore();

    const twig = (pts, w) => { x.strokeStyle = rgba(blend([54, 42, 36], L.top, 0.25 + L.night * 0.3)); x.lineWidth = w; x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke(); };
    const up = rnd() * 0.08;
    const arm = (s) => { twig([[s * 0.13, -0.52], [s * 0.25, -0.585 - up], [s * 0.37, -0.64 - up]], 0.014); twig([[s * 0.3, -0.61 - up], [s * 0.345, -0.7 - up]], 0.008); twig([[s * 0.325, -0.62 - up], [s * 0.4, -0.6 - up]], 0.008); };
    arm(1);

    const ball = (cx, cy, r, squash) => {
        const a = rnd() * 6; const path = () => { x.beginPath(); for (let i = 0; i <= 48; i += 1) { const q = i / 48 * TAU; const rr = r * (1 + 0.014 * Math.sin(q * 3 + a) + 0.009 * Math.sin(q * 7 + a * 2)); x.lineTo(cx + Math.cos(q) * rr, cy + Math.sin(q) * rr * squash); } x.closePath(); };
        x.save(); path(); x.clip();
        g = x.createRadialGradient(cx - r * 0.42, cy - r * 0.5, r * 0.05, cx - r * 0.1, cy - r * 0.1, r * 1.3);
        g.addColorStop(0, rgba(white)); g.addColorStop(0.42, rgba(blend(white, shade, 0.2))); g.addColorStop(0.75, rgba(blend(white, shade, 0.66))); g.addColorStop(1, rgba(blend(shade, L.top, 0.18)));
        x.fillStyle = g; x.fillRect(cx - r * 1.2, cy - r * 1.2, r * 2.4, r * 2.4);
        // Packed snow is pitted, and catches light from the ground on its dark side.
        for (let i = 0; i < 170; i += 1) { const q = rnd() * TAU; const d = Math.sqrt(rnd()) * r; x.fillStyle = rgba(rnd() < 0.5 ? white : shade, 0.05 + rnd() * 0.13); x.beginPath(); x.ellipse(cx + Math.cos(q) * d, cy + Math.sin(q) * d, r * (0.015 + rnd() * 0.06), r * (0.012 + rnd() * 0.035), rnd() * 3, 0, TAU); x.fill(); }
        x.lineWidth = r * 0.1; x.strokeStyle = rgba(L.glow, 0.45); x.beginPath(); x.arc(cx, cy, r, Math.PI * 0.92, Math.PI * 1.75); x.stroke();
        x.restore();
    };
    const under = (cx, cy, r) => { x.save(); x.translate(cx, cy); x.scale(1, 0.34); g = x.createRadialGradient(0, 0, 0, 0, 0, r); g.addColorStop(0, rgba(blend(shade, L.top, 0.55), 0.75)); g.addColorStop(1, rgba(shade, 0)); x.fillStyle = g; x.beginPath(); x.arc(0, 0, r, 0, TAU); x.fill(); x.restore(); };
    const tilt = (rnd() - 0.5) * 0.03;
    ball(0, -0.2, 0.245, 0.9);
    under(0, -0.385, 0.16);
    ball(tilt, -0.515, 0.175, 0.94);
    under(tilt, -0.66, 0.12);
    const hx = tilt * 1.8; const hy = -0.765;
    ball(hx, hy, 0.122, 0.98);
    // It was built where it stands: snow gathered round its foot.
    g = x.createLinearGradient(0, -0.06, 0, 0.04); g.addColorStop(0, rgba(blend(white, shade, 0.5), 0)); g.addColorStop(0.6, rgba(blend(white, shade, 0.5), 0.9)); g.addColorStop(1, rgba(blend(white, shade, 0.55), 0)); x.fillStyle = g; x.beginPath(); x.ellipse(0, -0.012, 0.225, 0.045, 0, 0, TAU); x.fill();
    arm(-1);

    const coal = rgba(blend([22, 26, 32], L.top, 0.3));
    for (const [a, b, r] of [[-0.042, -0.79, 0.0115], [0.036, -0.792, 0.0115], [-0.005, -0.56, 0.012], [0.002, -0.485, 0.012], [-0.038, -0.715, 0.005], [-0.014, -0.706, 0.005], [0.012, -0.706, 0.005], [0.034, -0.716, 0.005]]) {
        const ox = b < -0.68 ? hx : tilt; x.fillStyle = coal; x.beginPath(); x.ellipse(ox + a, b, r, r * 0.9, rnd() * 3, 0, TAU); x.fill();
    }
    g = x.createLinearGradient(0, -0.77, 0, -0.735); const car = blend([196, 120, 66], L.top, 0.2 + L.night * 0.35); g.addColorStop(0, rgba(blend(car, [255, 255, 255], 0.2))); g.addColorStop(1, rgba(blend(car, [30, 20, 20], 0.35)));
    x.fillStyle = g; x.beginPath(); x.moveTo(hx - 0.01, -0.768); x.quadraticCurveTo(hx - 0.06, -0.758, hx - 0.088, -0.738); x.quadraticCurveTo(hx - 0.05, -0.738, hx - 0.006, -0.742); x.fill();

    // The scarf carries the person's colour, dyed rather than lit.
    const wool = (l, a = 1) => `hsla(${hue},26%,${l * 0.55}%,${a})`;
    const wrap = () => { x.beginPath(); x.moveTo(hx - 0.118, -0.69); x.quadraticCurveTo(hx, -0.625, hx + 0.118, -0.69); x.quadraticCurveTo(hx + 0.137, -0.655, hx + 0.12, -0.63); x.quadraticCurveTo(hx, -0.555, hx - 0.122, -0.63); x.quadraticCurveTo(hx - 0.138, -0.66, hx - 0.118, -0.69); x.closePath(); };
    const tail = (a, b, len, w) => { x.beginPath(); x.moveTo(a - w, b); x.quadraticCurveTo(a - w * 1.2, b + len * 0.5, a - w * 0.7 + 0.012, b + len); x.lineTo(a + w * 1.1 + 0.012, b + len * 0.98); x.quadraticCurveTo(a + w * 1.1, b + len * 0.5, a + w, b); x.closePath(); };
    const cloth = (shape, x0, x1) => { g = x.createLinearGradient(x0, 0, x1, 0); g.addColorStop(0, wool(50)); g.addColorStop(0.4, wool(44)); g.addColorStop(1, wool(25)); x.fillStyle = g; shape(); x.fill(); x.save(); shape(); x.clip(); x.lineWidth = 0.004; for (let i = -40; i < 40; i += 1) { x.strokeStyle = wool(i % 2 ? 58 : 18, 0.28); x.beginPath(); x.moveTo(i * 0.01, -0.72); x.lineTo(i * 0.01 + 0.02, -0.3); x.stroke(); } x.restore(); };
    cloth(() => tail(hx + 0.062, -0.63, 0.2, 0.027), hx + 0.03, hx + 0.1);
    cloth(wrap, hx - 0.13, hx + 0.13);
    x.strokeStyle = wool(30); x.lineWidth = 0.005; for (let i = 0; i < 6; i += 1) { x.beginPath(); x.moveTo(hx + 0.05 + i * 0.0095, -0.432); x.lineTo(hx + 0.05 + i * 0.01 + 0.002, -0.408); x.stroke(); }

    // Some have a hat somebody no longer wears. Most do not.
    if (Math.round(hue) % 5 < 2) {
        const felt = blend([44, 46, 54], L.top, 0.3 + L.night * 0.25);
        g = x.createLinearGradient(hx - 0.1, 0, hx + 0.1, 0); g.addColorStop(0, rgba(blend(felt, L.lit, 0.3))); g.addColorStop(0.5, rgba(felt)); g.addColorStop(1, rgba(blend(felt, [0, 0, 0], 0.4))); x.fillStyle = g;
        x.save(); x.translate(hx, -0.855); x.rotate(-0.07);
        x.beginPath(); x.ellipse(0, 0, 0.15, 0.03, 0, 0, TAU); x.fill();
        x.beginPath(); x.moveTo(-0.088, 0); x.quadraticCurveTo(-0.092, -0.1, -0.066, -0.118); x.quadraticCurveTo(0, -0.1, 0.066, -0.118); x.quadraticCurveTo(0.094, -0.1, 0.088, 0); x.quadraticCurveTo(0, 0.022, -0.088, 0); x.fill();
        x.fillStyle = wool(32); x.beginPath(); x.moveTo(-0.089, -0.006); x.quadraticCurveTo(0, 0.016, 0.089, -0.006); x.lineTo(0.09, -0.032); x.quadraticCurveTo(0, -0.008, -0.09, -0.032); x.fill();
        x.fillStyle = rgba(white, 0.85); x.beginPath(); x.moveTo(-0.07, -0.113); x.quadraticCurveTo(-0.03, -0.136, 0, -0.112); x.quadraticCurveTo(0.04, -0.132, 0.068, -0.113); x.quadraticCurveTo(0, -0.092, -0.07, -0.113); x.fill();
        x.restore();
    }
    // Carried, and glowing in the person's own colour: here that is who is who.
    const lx = -0.365; const ly = -0.5;
    x.strokeStyle = coal; x.lineWidth = 0.008; x.beginPath(); x.moveTo(lx, -0.64 - up); x.lineTo(lx, ly - 0.05); x.stroke();
    x.fillStyle = `hsl(${hue},70%,78%)`; x.fillRect(lx - 0.034, ly - 0.05, 0.068, 0.095);
    x.fillStyle = '#fff'; x.globalAlpha = 0.8; x.beginPath(); x.ellipse(lx, ly + 0.01, 0.012, 0.026, 0, 0, TAU); x.fill(); x.globalAlpha = 1;
    x.fillStyle = coal; x.fillRect(lx - 0.043, ly + 0.042, 0.086, 0.014); x.beginPath(); x.moveTo(lx - 0.045, ly - 0.047); x.lineTo(lx, ly - 0.085); x.lineTo(lx + 0.045, ly - 0.047); x.fill(); x.fillRect(lx - 0.003, ly - 0.05, 0.006, 0.095);
    return c;
}

// ── snow in the air ─────────────────────────────────────────────────────────

/** Where a flake is on the picture: nearer ones spread a little and sit lower. */
const sx = (f) => f.x * (1 + 0.1 * f.z);
const sy = (f) => f.y + f.z * 0.15;

/** Draw the snow on one side of the snowmen. Lying snow is part of the ground, so it is faint. */
export function flakes(ctx, snow, front) {
    const dot = soft();
    for (const f of snow.flakes) {
        if ((f.z > 0.15) !== front) continue;
        // Out of focus when it comes right up to the glass.
        const close = clamp((f.z - 0.5) * 2);
        const r = f.r * (1.75 + f.z * 0.55) * (1 + close * 0.9);
        ctx.globalAlpha = f.lying ? 0.13 : 0.9 * (1 - close * 0.45) * (0.62 + 0.38 * clamp(f.z + 0.6));
        ctx.drawImage(dot, sx(f) - r, sy(f) - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
}
export function powder(ctx, snow, a) {
    if (snow.energy < 0.02) return;
    for (const p of snow.powder) { ctx.globalAlpha = a * snow.energy; const r = p.r; ctx.drawImage(haze(), sx(p) - r, p.y - r * 0.8, r * 2, r * 1.6); }
    ctx.globalAlpha = 1;
}
