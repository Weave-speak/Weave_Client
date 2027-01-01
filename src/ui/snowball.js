// A snowball, thrown at the screen from the other side of it.
//
// It comes in small, grows, and hits: a splat with lumps flying off it, which sticks for a
// moment and then slides down the glass and melts. It plays when Weave opens under a skin
// that asks for it, and when somebody throws one at you (/snowball).
//
// The one Weave opens with melts by itself. One that somebody threw stays until it is wiped
// off: a click in the middle of it, and then it slides and melts as the other does.
//
// One canvas over the whole window, there only while snow is on it. The canvas takes no
// clicks, so the mute button works through a faceful of snow; only the middle of a snowball
// that is waiting to be wiped does, with a button of its own that the keyboard reaches too.
// While they wait nothing moves, and nothing is redrawn.
//
// Its own animation frames, in the Android app too, and not the shared clock the ambience
// moves to (ui/ambient.js there): this happens once, now, to somebody whose phone may have
// been lying still for a minute.
//
// With reduced motion nothing flies: the splat fades in where it would have landed, and out.

const FLIGHT = 420;        // ms in the air
const STICK = 1000;        // ms after the hit before it starts to slide
const MELT = 1900;         // ms after the hit before it starts to fade
const END = 3300;          // ms after the hit when it is gone
const WIPED = 1.7;         // how much faster it goes once it has been wiped
const SPRAYED = 2600;      // ms after the hit when the last crumb has left the screen
const MIDDLE = 0.5;        // how much of the splat is its middle, for a click
const AT_ONCE = 4;         // snowballs on screen together; one more replaces the oldest

/**
 * Where in its life a snowball is, `t` milliseconds after it was thrown. Pure.
 *
 * `wipedAt` is for one that waits to be wiped off: when it was, on the same clock, or
 * Infinity while nobody has. Leave it out for one that melts by itself.
 */
export function snowballAt(t, { still = false, wipedAt = null } = {}) {
    let since = still ? t : t - FLIGHT;
    if (wipedAt !== null && since > STICK) {
        const wiped = t - Math.max(wipedAt, t - since + STICK);
        since = STICK + Math.max(0, wiped) * WIPED;
    }
    if (since < 0) return { stage: 'flying', flight: Math.max(0, t / FLIGHT), slide: 0, alpha: 1, since };
    if (since >= END) return { stage: 'gone', flight: 1, slide: 0, alpha: 0, since };
    const slide = still ? 0 : Math.max(0, (since - STICK) / (END - STICK));
    const fade = since < MELT ? 1 : 1 - (since - MELT) / (END - MELT);
    return { stage: 'splat', flight: 1, slide, alpha: still ? fade * Math.min(1, since / 300) : fade, since };
}

/** The splat's outline: points around a circle, as { angle, reach }, every other one long. */
export function splatOutline(random = Math.random, spikes = 15) {
    return Array.from({ length: spikes * 2 }, (_, i) => ({
        angle: ((i + (random() - 0.5) * 0.55) / (spikes * 2)) * Math.PI * 2,
        reach: i % 2 ? 0.62 + random() * 0.2 : 0.8 + random() * 0.58,
    }));
}

function makeSnowball({ random, still, centred, onHit, wipe }) {
    return {
        still,
        onHit,
        wipedAt: wipe ? Infinity : null,
        button: null,
        start: null,
        outline: splatOutline(random),
        // Where it lands and where it came from, as parts of the window.
        x: centred ? 0.5 : 0.34 + random() * 0.32,
        y: centred ? 0.46 : 0.32 + random() * 0.28,
        from: { x: random() < 0.5 ? 0.12 : 0.88, y: 0.12 + random() * 0.2 },
        lumps: Array.from({ length: 34 }, (_, i) => ({
            a: random() * Math.PI * 2, d: random() * 0.95, r: 0.1 + random() * 0.26, dark: i % 2 === 0,
        })),
        grain: Array.from({ length: 170 }, (_, i) => {
            const a = random() * Math.PI * 2;
            const d = Math.sqrt(random()) * 1.05;
            return [Math.cos(a) * d, Math.sin(a) * d, 0.006 + random() * 0.014, i % 2 === 0];
        }),
        spray: Array.from({ length: 46 }, () => ({
            a: random() * Math.PI * 2, v: 0.5 + random() * 1.9, r: 0.012 + random() * 0.045,
        })),
        drips: Array.from({ length: 6 }, () => ({
            x: (random() - 0.5) * 1.9, w: 0.016 + random() * 0.026, len: 0.3 + random() * 0.8,
        })),
    };
}

let canvas = null;
let frame = 0;
let balls = [];

/**
 * Throw one at this window. `centred` is the one Weave opens with; others land where they
 * land. `onHit` is called as it lands. With `wipe` it stays until somebody wipes it off, and
 * then it waits for a window that is hidden; otherwise it is quietly nothing where there is no
 * page, or nobody looking at it.
 */
export function throwSnowball({ centred = false, random = Math.random, onHit = null, wipe = false } = {}) {
    if (typeof document === 'undefined' || !document.body || (document.hidden && !wipe)) return false;
    balls.push(makeSnowball({ random, centred, still: prefersStill(), onHit, wipe }));
    if (balls.length > AT_ONCE) balls.shift().button?.remove();
    if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.className = 'snowball-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147482000';
        document.body.append(canvas);
        window.addEventListener('resize', again);
    }
    if (!frame) frame = requestAnimationFrame(draw);
    return true;
}

/** Draw once more, for snow that has been lying still. */
function again() {
    if (canvas && !frame) frame = requestAnimationFrame(draw);
}

/** Take every snowball off the screen now. */
export function clearSnowballs() {
    for (const b of balls) b.button?.remove();
    if (typeof window !== 'undefined') window.removeEventListener?.('resize', again);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    balls = [];
    canvas?.remove();
    canvas = null;
}

function draw(now) {
    frame = 0;
    const ctx = canvas?.getContext('2d');
    if (!ctx) { clearSnowballs(); return; }
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    balls = balls.filter((b) => {
        b.start ??= now;
        const at = snowballAt(now - b.start, { still: b.still, wipedAt: b.wipedAt });
        if (at.stage === 'gone') return false;
        // How long since it hit, which the wait does not hold back: crumbs fall all the same.
        at.hit = now - b.start - (b.still ? 0 : FLIGHT);
        if (at.stage === 'splat' && b.wipedAt === Infinity) offerWipe(b, w, h);
        if (at.stage === 'splat' && b.onHit) { const hit = b.onHit; b.onHit = null; hit(); }
        if (at.stage === 'flying') drawFlight(ctx, b, at, w, h);
        else drawSplat(ctx, b, at, w, h);
        return true;
    });
    if (!balls.length) clearSnowballs();
    // Snow that is only waiting to be wiped off does not move, so it is left as it is drawn.
    else if (!balls.every((b) => b.wipedAt === Infinity && now - b.start > FLIGHT + SPRAYED)) frame = requestAnimationFrame(draw);
}

/** How big a splat is in this window, and the place to click to be rid of it. */
const splatSize = (w, h) => Math.min(w, h) * 0.34;

function offerWipe(b, w, h) {
    if (!b.button) {
        const el = b.button = document.createElement('button');
        el.type = 'button';
        el.className = 'snowball-wipe';
        // Nothing is written on the snow: only a screen reader is told what it is for.
        el.setAttribute('aria-label', 'Wipe the snow off');
        el.style.cssText = 'all:unset;position:fixed;z-index:2147482001;box-sizing:border-box;border-radius:50%;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent';
        el.addEventListener('focus', () => { if (el.matches?.(':focus-visible')) el.style.outline = '3px solid #2f4d66'; });
        el.addEventListener('blur', () => { el.style.outline = ''; });
        el.addEventListener('click', () => {
            b.wipedAt = performance.now() - b.start;
            el.remove();
            b.button = null;
            again();
        });
        document.body.append(el);
    }
    const r = splatSize(w, h) * MIDDLE;
    Object.assign(b.button.style, { left: `${b.x * w - r}px`, top: `${b.y * h - r}px`, width: `${r * 2}px`, height: `${r * 2}px` });
}

function snow(ctx, x, y, r) {
    const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.65, '#e9f2f8');
    g.addColorStop(1, '#afc7d6');
    return g;
}

function drawFlight(ctx, b, at, w, h) {
    // It is coming towards you, so it grows faster the nearer it is.
    const k = at.flight ** 2.4;
    const x = (b.from.x + (b.x - b.from.x) * at.flight) * w;
    const y = (b.from.y + (b.y - b.from.y) * at.flight) * h - Math.sin(at.flight * Math.PI) * h * 0.07;
    const r = 5 + k * Math.min(w, h) * 0.17;
    ctx.fillStyle = snow(ctx, x, y, r);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
}

function drawSplat(ctx, b, at, w, h) {
    const size = splatSize(w, h);
    const x = b.x * w;
    const y = b.y * h + at.slide ** 1.7 * h * 0.3;
    // Out past its size and back, in the first tenth of a second: the smack.
    const hit = b.still ? 1 : Math.min(1, at.hit / 110);
    const R = size * (0.55 + 0.45 * hit + 0.09 * Math.sin(hit * Math.PI));

    ctx.save();
    ctx.globalAlpha = at.alpha;

    // Powder over the rest of the glass, gone in a moment. Kept faint: a white flash across
    // a whole screen in a dark room hurts.
    if (!b.still && at.hit < 700) {
        const g = ctx.createRadialGradient(x, y, R * 0.5, x, y, Math.max(w, h) * 0.75);
        g.addColorStop(0, 'rgba(233, 242, 248, 0.34)');
        g.addColorStop(1, 'rgba(175, 199, 214, 0)');
        ctx.globalAlpha = at.alpha * (1 - at.hit / 700);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = at.alpha;
    }

    // What runs down the glass as it lets go.
    if (at.slide > 0) {
        for (const d of b.drips) {
            const len = d.len * R * Math.min(1, at.slide * 1.6);
            const dw = d.w * R;
            const top = y + R * 0.74;
            // Faded in from the top, so that it runs out of the splat rather than starting
            // at a hard edge that shows through once the splat is half melted.
            const g = ctx.createLinearGradient(0, top, 0, top + len + dw);
            g.addColorStop(0, 'rgba(214, 229, 239, 0)');
            g.addColorStop(0.55, 'rgba(214, 229, 239, 0.5)');
            g.addColorStop(1, 'rgba(214, 229, 239, 0.9)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.moveTo(x + d.x * R * 0.6 - dw, top);
            ctx.lineTo(x + d.x * R * 0.6 - dw * 0.7, top + len);
            ctx.arc(x + d.x * R * 0.6, top + len, dw * 0.9, Math.PI, 0, true);
            ctx.lineTo(x + d.x * R * 0.6 + dw, top);
            ctx.fill();
        }
    }

    // The splat is one picture, drawn once, so that it fades as one thing: faded part by part,
    // every lump would show through the one in front of it.
    b.picture ??= splatPicture(b, Math.min(512, Math.ceil(size)));
    const reach = R * PICTURE_REACH;
    const tall = reach * (1 + at.slide * 0.22);
    ctx.drawImage(b.picture, x - reach, y - reach, reach * 2, reach + tall);

    // Lumps knocked off it, thrown outwards and then falling.
    if (!b.still && at.hit < SPRAYED) {
        const s = at.hit / 1000;
        ctx.fillStyle = '#eef5fa';
        for (const p of b.spray) {
            const out = (0.7 + p.v * (1 - Math.exp(-s * 5)) * 0.75) * R;
            ctx.beginPath();
            ctx.arc(x + Math.cos(p.a) * out, b.y * h + Math.sin(p.a) * out + s * s * h * 0.34, p.r * R, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

/** How far the picture extends from the middle, in splat radii: room for the longest spike. */
const PICTURE_REACH = 1.5;

/** One snowball's splat, `R` pixels in radius. */
function splatPicture(b, R) {
    const c = document.createElement('canvas');
    c.width = c.height = Math.ceil(R * PICTURE_REACH * 2);
    const ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.scale(R, R);

    const outline = (grow) => {
        // Through the middles of the edges, with the points as handles: lumps, not spikes.
        const pts = b.outline.map((p) => [Math.cos(p.angle) * p.reach * grow, Math.sin(p.angle) * p.reach * grow]);
        const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        ctx.beginPath();
        ctx.moveTo(...mid(pts.at(-1), pts[0]));
        pts.forEach((p, i) => ctx.quadraticCurveTo(...p, ...mid(p, pts[(i + 1) % pts.length])));
        ctx.closePath();
    };
    // Thin at the rim, where the glass shows through a little, and packed in the middle.
    outline(1.06);
    ctx.fillStyle = 'rgba(196, 215, 227, 0.72)';
    ctx.shadowColor = 'rgba(16, 32, 46, 0.5)';
    ctx.shadowBlur = R * 0.07;
    ctx.shadowOffsetY = R * 0.025;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    outline(0.97);
    ctx.fillStyle = snow(ctx, 0, 0, 1.15);
    ctx.fill();

    ctx.save();
    ctx.clip();
    for (const l of b.lumps) {
        const x = Math.cos(l.a) * l.d;
        const y = Math.sin(l.a) * l.d;
        const g = ctx.createRadialGradient(x - l.r * 0.3, y - l.r * 0.4, 0, x, y, l.r);
        g.addColorStop(0, l.dark ? 'rgba(140, 170, 190, 0.34)' : 'rgba(255, 255, 255, 0.95)');
        g.addColorStop(1, l.dark ? 'rgba(140, 170, 190, 0)' : 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, l.r, 0, Math.PI * 2);
        ctx.fill();
    }
    for (const [x, y, r, dark] of b.grain) {
        ctx.fillStyle = dark ? 'rgba(125, 158, 180, 0.3)' : 'rgba(255, 255, 255, 0.9)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
    return c;
}

function prefersStill() {
    try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
        return false;
    }
}
