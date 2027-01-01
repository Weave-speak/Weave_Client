// The snow globe: what a skin may put behind the conversation in place of the strands.
//
// It answers the same question the strands do, who is here and is anybody talking, in
// another picture. There is one snowman in the globe for each person online, carrying a
// lantern in that person's colour. The snow lies still until there is noise, and then it is stirred: flakes
// lift off the ground, swirl for as long as the noise goes on, and drift back down when it
// stops. The globe itself never moves. Nobody is shaking it; the talking is.
//
// It is the strands' renderer with a different drawing: the lifecycle (start, stop, hidden
// windows, the frame cap) and the coming and going of people are inherited, so there is one
// answer to "when does the room background run". What it looks like is in globe-art.js.
//
// At rest by day it is not redrawn at all. At night the northern lights move, a few times a
// second. This file is the same in Weave_Client and the Android app.

import { WeaveBackground } from './weave-background.js';
import {
    TAU, clamp, mix, blend, picture, lightAt, moonPhase, drawMoon, seeded, sky, land, aurora, powder, flakes, snowman, MAN,
} from './globe-art.js';

/** Quieter than this is a room with nobody talking: a fan, a keyboard, an open microphone. */
export const STIR_AT = 0.05;

/** How often the northern lights move while nothing else does. */
const AURORA_MS = 120;
/** A window being dragged to a new size keeps its old picture, stretched, until it stops. */
const SETTLE_MS = 180;
/** How close to the glass a flake may come. */
const GLASS = 0.94;

/** The top of the snow on the ground: a shallow bowl, as it settles in a round glass. */
const groundAt = (x, z) => 0.56 + 0.07 * (x * x + z * z);

/** What is in the water: flakes, and the finest of it, too small to see one by one. */
export class Snow {
    constructor(count, random = Math.random) {
        this.random = random;
        this.energy = 0;             // how stirred it is, 0..1
        this.flying = 0;
        this.t = random() * 50;
        this.flakes = Array.from({ length: count }, () => {
            const a = random() * TAU;
            const d = Math.sqrt(random()) * 0.72;
            const x = Math.cos(a) * d;
            const z = Math.sin(a) * d;
            return { x, y: groundAt(x, z), z, vx: 0, vy: 0, vz: 0, r: 0.0026 + random() ** 2.6 * 0.0085, own: random() * TAU, lying: true };
        });
        this.powder = Array.from({ length: 16 }, () => ({ x: random() * 1.2 - 0.6, y: random() * 1.1 - 0.6, z: random() * 1.2 - 0.6, r: 0.3 + random() * 0.35 }));
    }

    /** Move it all on by `dt` seconds of `noise`. Returns how many flakes are in the air. */
    step(dt, noise) {
        const rnd = this.random;
        const heard = noise > STIR_AT ? Math.min(1, noise) : 0;
        // Noise takes hold quickly, and the globe is slow to forget it.
        this.energy += (heard - this.energy) * Math.min(1, dt * (heard > this.energy ? 3.2 : 0.5));
        if (!heard && this.energy < 0.008) this.energy = 0;
        const e = this.energy;
        const t = this.t += dt;
        // Which way round the water is going. It wanders, so a long talk is not a wheel.
        const spin = 1.5 * e * (Math.sin(t * 0.16) >= 0 ? 1 : -1);
        const wander = 0.035 + 0.3 * e;
        const k = Math.min(1, dt * 2.6);
        let flying = 0;
        for (const f of this.flakes) {
            if (f.lying) {
                if (!e || rnd() > e * 1.5 * dt) continue;
                f.lying = false;
                f.vx = (rnd() - 0.5) * e;
                f.vy = -(0.5 + rnd() * 1.1) * (0.35 + e);
                f.vz = (rnd() - 0.5) * e;
            }
            flying += 1;
            const [u, v] = this._flow(f, t, e, spin);
            // Each has its own way of falling, which also keeps them from bunching up; and
            // what goes round is held in, or it would all end up against the glass.
            const q = f.own * 7;
            const pull = Math.max(0, Math.hypot(f.x, f.z) - 0.25) * spin * spin * 0.55;
            f.vx += (u - f.x * pull + Math.sin(t * (0.9 + (q % 1)) + f.own) * wander - f.vx) * k;
            f.vy += (v + Math.cos(t * (0.8 + (q % 1.3)) + q) * wander * (e ? 0.8 : 0.3) + 0.085 + f.r * 9 - f.vy) * k;
            f.vz += (f.x * spin - f.z * pull + Math.sin(t * (1.1 + (q % 0.9)) + q * 2) * wander - f.vz) * k;
            f.x += f.vx * dt;
            f.y += f.vy * dt;
            f.z += f.vz * dt;

            const d = Math.hypot(f.x, f.y, f.z);
            if (d > GLASS) {
                const nx = f.x / d;
                const ny = f.y / d;
                const nz = f.z / d;
                const into = f.vx * nx + f.vy * ny + f.vz * nz;
                if (into > 0) { f.vx -= into * nx; f.vy -= into * ny; f.vz -= into * nz; }
                f.x = nx * GLASS;
                f.y = ny * GLASS;
                f.z = nz * GLASS;
            }
            const ground = groundAt(f.x, f.z);
            if (f.y >= ground && f.vy >= 0) {
                f.y = ground;
                f.vx = f.vy = f.vz = 0;
                f.lying = true;
                flying -= 1;
            }
        }
        for (const p of this.powder) {
            const [u, v] = this._flow(p, t, e, spin);
            p.x = clamp(p.x + u * dt * 0.6, -0.62, 0.62);
            p.y = clamp(p.y + (v * 0.5 + 0.02) * dt, -0.6, 0.5);
            p.z = clamp(p.z + p.x * spin * dt * 0.6, -0.6, 0.6);
        }
        this.flying = flying;
        return flying;
    }

    /** Where the water is going: eddies, a turn about the upright axis, up the middle. */
    _flow({ x, y, z }, t, e, spin) {
        const u = -2.1 * Math.sin(2.3 * x + t * 0.5) * Math.sin(2.1 * y - t * 0.37)
            + 1.1 * Math.sin(4.4 * x - t * 0.7 + z * 2) * Math.cos(3.7 * y + t * 0.6);
        const v = -2.3 * Math.cos(2.3 * x + t * 0.5) * Math.cos(2.1 * y - t * 0.37)
            - 1.3 * Math.cos(4.4 * x - t * 0.7 + z * 2) * Math.sin(3.7 * y + t * 0.6);
        const lift = Math.sqrt(e) * (0.3 - (x * x + z * z) * 0.45) + Math.max(0, y - 0.2) * e * 0.4;
        return [u * 0.2 * e - z * spin, v * 0.2 * e - lift];
    }
}

/**
 * Where `n` people stand, back row first: { x, y, s }, with (x, y) between the feet and s the
 * height. They shrink as the globe fills, so a busy server is a crowd rather than a pile.
 */
export function places(n) {
    if (n <= 0) return [];
    const rows = Math.max(1, Math.round(Math.sqrt(n / 2.8)));
    const out = [];
    let left = n;
    for (let r = 0; r < rows; r += 1) {
        const count = Math.ceil(left / (rows - r));
        left -= count;
        const near = rows === 1 ? 0.5 : r / (rows - 1);
        const y = mix(0.55, 0.76, near);
        const w = Math.sqrt(1 - y * y) * 0.86;
        // Every other row stands in the gaps of the one before it.
        const gap = (w * 2) / (count + (rows > 1 ? 0.45 : 0));
        const from = -w + (rows > 1 && r % 2 ? gap * 0.45 : 0);
        const s = Math.min(rows === 1 ? 0.46 : 0.38, gap / 0.6) * mix(0.84, 1, near);
        for (let i = 0; i < count; i += 1) {
            // Not a parade: each a little out of line, and not all of a height.
            const aside = count > 1 ? Math.sin(i * 12.9 + r * 7.7) * gap * 0.13 : 0;
            out.push({ x: from + gap * (i + 0.5) + aside, y: y + Math.sin(i * 5.1 + r) * 0.018, s: s * (0.93 + 0.07 * Math.cos(i * 3.3)) });
        }
    }
    return out.sort((a, b) => a.y - b.y);
}

/** How strongly it is drawn. Less than it could be: messages are read over it. */
const STRENGTH = 0.85;
const FLAKES = 850;

/** Where the moon hangs, and how big. */
const MOON = { x: 0.3, y: -0.45, r: 0.095 };

export class SnowGlobe extends WeaveBackground {
    /** As WeaveBackground, and `hour()`: the time of day, 0 to 24. Local time unless given.
     *  And `moon()`: its phase, 0 to 1. Tonight's unless given. */
    constructor(canvas, opts = {}) {
        super(canvas, opts);
        this.random = opts.random ?? Math.random;
        this.hourNow = opts.hour ?? (() => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; });
        this.phaseNow = opts.moon ?? (() => moonPhase());
        this.snow = null;
        this.time = 0;
        this.men = new Map();      // id -> { x, y, s }, easing to its place as people come and go
        this.sprites = new Map();  // what each of them looks like, by colour and size
        this.store = {};
        this._built = '';
        this._drawn = null;        // what the canvas last showed, when that was a globe at rest
        this._shown = 0;
    }

    _resume() {
        this._drawn = null;
        super._resume();
    }

    stop() {
        super.stop();
        // The canvas goes back to the strands as it was lent.
        if (this.canvas.style) this.canvas.style.opacity = '';
    }

    get energy() { return this.snow?.energy ?? 0; }

    /** Move each snowman towards its place. Returns whether any is still on the way. */
    _stand(dt) {
        const slots = places(this.order.length);
        const k = this.reduceMotion ? 1 : Math.min(1, dt * 3);
        let moving = false;
        this.order.forEach((id, i) => {
            const to = slots[i];
            const man = this.men.get(id);
            if (!man) { this.men.set(id, { ...to }); moving = true; return; }
            for (const key of ['x', 'y', 's']) {
                const gap = to[key] - man[key];
                if (Math.abs(gap) < 0.001) man[key] = to[key];
                else { man[key] += gap * k; moving = true; }
            }
        });
        for (const id of [...this.men.keys()]) if (!this.strands.has(id)) { this.men.delete(id); moving = true; }
        for (const st of this.strands.values()) if (Math.abs(st.target - st.present) > 0.01) moving = true;
        return moving;
    }

    /** Whether there is a canvas to draw on, with its pictures ready for the size and hour. */
    _ready(now) {
        const c = this.canvas;
        const d = Math.min(this._devicePixelRatio(), this.maxDpr);
        const w = c.clientWidth;
        const h = c.clientHeight;
        if (!w || !h) return false;
        // A quarter of an hour at a time: the light changes slower than anybody would notice.
        const hour = Math.floor(this.hourNow() * 4) / 4;
        const size = `${w}x${h}@${d}`;
        const key = `${size}|${hour}`;
        if (key === this._built) return true;
        if (this._built && size !== this._size) { this._size = size; this._sizedAt = now; }
        if (this._built && now - (this._sizedAt ?? -Infinity) < SETTLE_MS) return true;
        this._size = size;
        this._built = key;
        Object.assign(this, { w, h, d, hour });
        c.width = Math.round(w * d);
        c.height = Math.round(h * d);
        this._build();
        // Snow in daylight is bright, so by day the globe steps back a little behind the text.
        if (c.style) c.style.opacity = String(STRENGTH - 0.22 * (1 - this.light.night));
        this._drawn = null;
        return true;
    }

    _animate(now) {
        if (this._gate && !this._gate.due(now)) { this._handle = this._raf(this._animate); return; }
        const dt = Math.min(0.1, this._last ? (now - this._last) / 1000 : 0.016);
        this._last = now;

        let state;
        try { state = this.getState() || {}; } catch { state = {}; }
        this._sync(state.participants || [], dt);
        if (this._ready(now)) {
            const moving = this._stand(dt);
            this.time += dt;
            const flying = this.snow.step(dt, this.reduceMotion ? 0 : Number(state.noise) || 0);

            // At rest there is nothing to draw that is not already on the canvas, unless it
            // is night, and then only now and then.
            const key = `${this._built}|${this.order.map((id) => `${id}:${this.strands.get(id).hue}`).join()}`;
            const resting = !moving && !flying && this.energy === 0;
            const shimmer = this.light.night > 0 && !this.reduceMotion && now - this._shown >= AURORA_MS;
            if (!resting || this._drawn !== key || shimmer) {
                this._paint();
                this._shown = now;
                this._drawn = resting ? key : null;
            }
        }
        this._handle = this._raf(this._animate);
    }

    /** Paint everything that keeps still, for this size and this light. */
    _build() {
        const { w, h, d } = this;
        // It hangs between the room's name and the message bar, both of which lie over the
        // canvas.
        const top = h > 420 ? 62 : 6;
        const room = h - top - (h > 420 ? 86 : 6);
        const R = Math.min(w * 0.48, room / 2);
        Object.assign(this, { R, cx: w / 2, cy: top + room / 2 });
        this.snow ??= new Snow(FLAKES, this.random);

        const light = lightAt(this.hour);
        const L = { ...light, lit: blend(light.lit, light.shade, 0.3), low: blend(light.low, light.glow, 0.12) };
        this.light = L;
        // A picture of the globe alone, not of the whole canvas: three of these are kept.
        const side = Math.ceil(R * 2 * d);
        const layer = (fn) => {
            const c = picture(side, side);
            const x = c.getContext('2d');
            x.translate(side / 2, side / 2);
            x.scale(R * d, R * d);
            x.lineJoin = 'round';
            x.beginPath();
            x.arc(0, 0, 0.995, 0, TAU);
            x.clip();
            fn(x);
            return c;
        };
        // No hard edge anywhere: the picture fades out before the glass does.
        const fade = (x) => {
            x.globalCompositeOperation = 'destination-in';
            const g = x.createRadialGradient(0, 0, 0.7, 0, 0, 1);
            g.addColorStop(0, 'rgba(0,0,0,1)');
            g.addColorStop(0.55, 'rgba(0,0,0,.86)');
            g.addColorStop(1, 'rgba(0,0,0,0)');
            x.fillStyle = g;
            x.fillRect(-1.1, -1.1, 2.2, 2.2);
            x.globalCompositeOperation = 'source-over';
        };
        this.back = layer((x) => { sky(x, L, seeded(8)); drawMoon(x, MOON.x, MOON.y, MOON.r, L, this.phaseNow()); fade(x); });
        this.mid = layer((x) => { land(x, L, seeded(19)); fade(x); });
        this.front = layer((x) => {
            const g = x.createRadialGradient(0.1, 0.12, 0.86, 0.01, 0.02, 1);
            g.addColorStop(0, 'rgba(200,222,236,0)');
            g.addColorStop(0.9, 'rgba(200,222,236,.16)');
            g.addColorStop(1, 'rgba(200,222,236,0)');
            x.fillStyle = g;
            x.fillRect(-1, -1, 2, 2);
        });
        this.sprites.clear();
    }

    _man(hue, s) {
        // In steps, so that a globe filling up does not roll every snowman again each frame.
        const px = Math.max(48, Math.ceil(s * this.R * this.d / 24) * 24);
        const key = `${hue}|${px}`;
        let c = this.sprites.get(key);
        if (!c) {
            if (this.sprites.size > 120) this.sprites.clear();
            c = snowman(px, hue, this.light);
            this.sprites.set(key, c);
        }
        return c;
    }

    _paint() {
        const { ctx, d, R, light } = this;
        const x0 = Math.round((this.cx - R) * d);
        const y0 = Math.round((this.cy - R) * d);
        const inside = (r) => {
            ctx.save();
            ctx.translate(this.cx * d, this.cy * d);
            ctx.scale(R * d, R * d);
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, TAU);
            ctx.clip();
        };
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        ctx.drawImage(this.back, x0, y0);
        inside(0.985);
        aurora(ctx, { x: -1, y: -0.98, w: 2, h: 1.25 }, this.time, light.night * 0.8, this.store);
        ctx.restore();
        ctx.drawImage(this.mid, x0, y0);
        inside(0.965);
        powder(ctx, this.snow, 0.13);
        flakes(ctx, this.snow, false);
        // Furthest first, so the ones in front are drawn over them.
        const order = this.order.filter((p) => this.men.has(p)).sort((a, b) => this.men.get(a).y - this.men.get(b).y);
        for (const who of order) {
            const q = this.men.get(who);
            const st = this.strands.get(who);
            if (st.present < 0.02) continue;
            // It rises out of the snow when somebody arrives and sinks back into it when they go.
            const s = q.s * (0.7 + 0.3 * st.present);
            const tall = q.s * st.present;
            ctx.globalAlpha = Math.min(1, st.present * 1.4);
            ctx.drawImage(this._man(st.hue, q.s), q.x - s * MAN.w / 2, q.y - tall * MAN.foot, s * MAN.w, tall * MAN.h);
            this._glow(q, st, who);
        }
        ctx.globalAlpha = 1;
        flakes(ctx, this.snow, true);
        powder(ctx, this.snow, 0.05);
        ctx.restore();
        ctx.drawImage(this.front, x0, y0);
    }

    /** A lantern's light: round the lantern itself, and on the snow under it. */
    _glow(q, st, who) {
        const { ctx } = this;
        const glow = this.store[st.hue] ??= (() => {
            const c = picture(96, 96);
            const x = c.getContext('2d');
            const g = x.createRadialGradient(48, 48, 0, 48, 48, 48);
            g.addColorStop(0, `hsla(${st.hue},75%,72%,.85)`);
            g.addColorStop(0.22, `hsla(${st.hue},65%,58%,.34)`);
            g.addColorStop(1, `hsla(${st.hue},60%,45%,0)`);
            x.fillStyle = g;
            x.fillRect(0, 0, 96, 96);
            return c;
        })();
        const x = q.x - q.s * 0.365;
        const y = q.y - q.s * 0.49;
        const r = q.s * 0.62;
        const flicker = 0.95 + 0.05 * Math.sin(this.time * 5 + String(who).length);
        const bright = mix(0.45, 1, this.light.night) * st.present * flicker;
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = bright;
        ctx.drawImage(glow, x - r, y - r, r * 2, r * 2);
        ctx.globalAlpha = bright * 0.6;
        ctx.drawImage(glow, x - r * 0.9, q.y - r * 0.2, r * 1.8, r * 0.44);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
    }
}
