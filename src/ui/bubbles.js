// The bubbles that drift over the chat.
//
// Ported from the web app's bubbles.js, keeping what made it pleasant: small round photos
// moving slowly, bouncing off each other and the edges, which can be picked up and dropped
// somewhere else — or thrown — and which open on a plain click. Plain DOM elements moved by transform —
// a canvas would need its own hit-testing, its own labels and its own focus handling, and
// there are never more than a handful of these.
//
// The physics is pure functions (stepBubbles, throwVelocity) so it can be tested without a
// browser; the class around them owns the elements, the pointer and the clock.
//
// Stopping freezes the bubbles where they are rather than hiding them: they stay visible,
// clickable and draggable. "Still background" and reduced motion ask for stillness, not for
// a feature to vanish. A throw is motion, so while stopped a bubble is only ever put down.

/** 48px across: big enough to recognise a face, small enough not to cover a sentence. */
export const BUBBLE_RADIUS = 24;
const MIN_SPEED = 8;     // px/s
const MAX_SPEED = 18;    // px/s — ambient, never something to chase
const DRAG_THRESHOLD = 5;
// Slow things do not need sixty frames a second; twenty-four is smooth at these speeds and
// is a third of the work. A thrown bubble is not slow, and gets every frame until it is.
const FRAME_INTERVAL = 1 / 24;

/** As fast as a throw can be, px/s: across a wide chat in about a second, still followable. */
export const MAX_THROW = 1600;
const MIN_THROW = 60;        // slower than this at the release is putting it down
const THROW_WINDOW = 100;    // ms of movement a throw is measured over
const THROW_PAUSE = 50;      // ms without movement before letting go: it had been stopped
const BOUNCE_KEEP = 0.8;     // of its speed, after an edge
const KNOCK_KEEP = 0.9;      // of the closing speed, after another bubble
const SETTLE_RATE = 0.8;     // per second: how quickly a throw fades back into drifting
const CARRY_TURN = 40;       // px/s sideways before a carried bubble turns to face that way

/** A random heading at an unhurried speed. */
export function randomVelocity(random = Math.random) {
    const speed = MIN_SPEED + random() * (MAX_SPEED - MIN_SPEED);
    const angle = random() * Math.PI * 2;
    return { vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed };
}

/**
 * A fresh drift that sets off the way the bubble already faces, so that art drawn in front
 * of it does not turn round merely because it was put down.
 */
export function driftFacing(heading, random = Math.random) {
    const v = randomVelocity(random);
    if (heading === 'left') v.vx = -Math.abs(v.vx);
    if (heading === 'right') v.vx = Math.abs(v.vx);
    return v;
}

/**
 * How fast a pointer was going at time `now` (ms), from where it has lately been, px/s.
 *
 * Measured over the last tenth of a second and not the last two events, which can be a
 * millisecond apart and say anything at all. Zero when it had already stopped.
 *
 * @param {{x: number, y: number, t: number}[]} samples oldest first
 */
export function pointerVelocity(samples, now) {
    const recent = samples.filter((s) => now - s.t <= THROW_WINDOW);
    const last = recent.at(-1);
    if (recent.length < 2 || now - last.t > THROW_PAUSE) return { vx: 0, vy: 0 };
    const first = recent[0];
    // Never less than a frame: a mouse can report twice within one, and dividing by next to
    // nothing turns a twitch into a throw.
    const seconds = Math.max(16, last.t - first.t) / 1000;
    return { vx: (last.x - first.x) / seconds, vy: (last.y - first.y) / seconds };
}

/** The velocity a release gives a bubble, capped — or null when it was only put down. */
export function throwVelocity(samples, now) {
    const { vx, vy } = pointerVelocity(samples, now);
    const speed = Math.hypot(vx, vy);
    if (speed < MIN_THROW) return null;
    const scale = Math.min(1, MAX_THROW / speed);
    return { vx: vx * scale, vy: vy * scale };
}

/** Still flying, as opposed to drifting. */
export const isFlying = (b) => Math.hypot(b.vx, b.vy) > MAX_SPEED + 1;

/**
 * Ease a bubble's speed towards the drifting range, keeping its direction. Exponential, so
 * it comes out the same however the time is cut into frames.
 *
 * One at an exact standstill is left there: that is a bubble somebody clicked, waiting beside
 * the conversation it opened.
 */
export function settle(b, dt) {
    const speed = Math.hypot(b.vx, b.vy);
    if (!speed || (speed >= MIN_SPEED && speed <= MAX_SPEED)) return b;
    const goal = speed > MAX_SPEED ? MAX_SPEED : MIN_SPEED;
    const scale = (goal + (speed - goal) * Math.exp(-SETTLE_RATE * dt)) / speed;
    b.vx *= scale;
    b.vy *= scale;
    return b;
}

/** Stop a flight where it is, leaving an ordinary drift the same way. */
export function calm(b) {
    const speed = Math.hypot(b.vx, b.vy);
    if (speed > MAX_SPEED) {
        b.vx *= MAX_SPEED / speed;
        b.vy *= MAX_SPEED / speed;
    }
    return b;
}

/** Speed after an edge: a throw loses some, a drift none, or it would grind to a halt. */
const bounced = (v) => Math.max(Math.abs(v) * BOUNCE_KEEP, Math.min(Math.abs(v), MAX_SPEED));

/**
 * Move every bubble `dt` seconds within a `w` × `h` field: drift, bounce off the edges, and
 * push apart any two that touch, swapping the parts of their velocities that point at each
 * other — an equal-mass elastic collision, which reads as two soap bubbles meeting. A thrown
 * one does the same, losing a little each time, and settles back into drifting.
 *
 * Mutates the bubbles in place and returns them. A held bubble neither moves nor is moved.
 * Deliberately O(n²): there are a few of these, not a few hundred.
 */
export function stepBubbles(list, w, h, dt) {
    if (!w || !h) return list;
    // No bubble may cover more than its own radius at once, or a hard throw on a slow frame
    // would pass straight through another. Drifting never needs more than the one step.
    let fastest = 0;
    for (const b of list) if (!b.dragging) fastest = Math.max(fastest, Math.hypot(b.vx, b.vy));
    const steps = Math.min(16, Math.max(1, Math.ceil(fastest * dt / BUBBLE_RADIUS)));
    for (let i = 0; i < steps; i += 1) stepOnce(list, w, h, dt / steps);
    return list;
}

function stepOnce(list, w, h, dt) {
    for (const b of list) {
        if (b.dragging) continue;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (b.x - b.r < 0) { b.x = b.r; b.vx = bounced(b.vx); }
        if (b.x + b.r > w) { b.x = w - b.r; b.vx = -bounced(b.vx); }
        if (b.y - b.r < 0) { b.y = b.r; b.vy = bounced(b.vy); }
        if (b.y + b.r > h) { b.y = h - b.r; b.vy = -bounced(b.vy); }
        settle(b, dt);
    }
    for (let i = 0; i < list.length; i += 1) {
        const a = list[i];
        if (a.dragging) continue;
        for (let j = i + 1; j < list.length; j += 1) {
            const b = list[j];
            if (b.dragging) continue;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const dist = Math.hypot(dx, dy) || 0.001;
            const minDist = a.r + b.r;
            if (dist >= minDist) continue;
            const overlap = (minDist - dist) / 2;
            const nx = dx / dist;
            const ny = dy / dist;
            a.x -= nx * overlap; a.y -= ny * overlap;
            b.x += nx * overlap; b.y += ny * overlap;
            const av = a.vx * nx + a.vy * ny;
            const bv = b.vx * nx + b.vy * ny;
            const closing = av - bv;
            // Overlapping but already parting — dropped on top of one another, or pressed
            // together by an edge. Swapping again would send them back into each other.
            if (closing <= 0) continue;
            // Losing a little also means a thrown bubble that meets a resting one squarely
            // keeps some way on, where a perfect swap would stop it dead.
            const swap = closing > MAX_SPEED * 2 ? closing * (1 + KNOCK_KEEP) / 2 : closing;
            a.vx -= swap * nx; a.vy -= swap * ny;
            b.vx += swap * nx; b.vy += swap * ny;
        }
    }
    // Being pushed off another bubble can put one through an edge.
    for (const b of list) if (!b.dragging) clampBubble(b, w, h);
}

/**
 * Which way a bubble is going, for a skin that draws something in front of it — a team of
 * reindeer, say — and has to know which side "in front" is. Only left or right: a skin can
 * flip a picture, and a finer heading would turn it round on every glancing collision.
 *
 * A bubble that is held still, or drifting straight up or down, keeps the heading it had, so
 * a picture does not flip just because somebody picked the bubble up. Carried sideways, it
 * turns to face the way it is being taken.
 */
export function headingOf(vx, previous = null) {
    if (vx < 0) return 'left';
    if (vx > 0) return 'right';
    return previous;
}

/** Keep a bubble inside the field — after a resize, or while it is being dragged. */
export function clampBubble(b, w, h) {
    b.x = Math.min(Math.max(b.r, b.x), Math.max(b.r, w - b.r));
    b.y = Math.min(Math.max(b.r, b.y), Math.max(b.r, h - b.r));
    return b;
}

export class BubblesField {
    /**
     * @param {HTMLElement} layer   the element the bubbles live in; they never leave it
     * @param {object} options
     * @param {(id: string) => void} options.onOpen  a bubble was clicked, not dragged
     */
    constructor(layer, { onOpen = () => {} } = {}) {
        this.layer = layer;
        this.onOpen = onOpen;
        this.bubbles = new Map();
        this.frame = 0;
        this.last = 0;
        this.acc = 0;
        this.wanted = false;
        this.tick = this.tick.bind(this);
        this.onVisibility = () => this.sync();
        document.addEventListener('visibilitychange', this.onVisibility);
        // Asked for while a bubble is in the air, stillness should not wait for it to land.
        this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
        this.reducedMotion.addEventListener('change', this.onVisibility);
        // The chat shrinks under them when the window does, or the composer grows, and
        // bubbles that are not moving would otherwise be left outside it.
        this.resized = new ResizeObserver(() => this.clampAll());
        this.resized.observe(layer);
    }

    /** Whether the bubbles should be moving. They are always shown; this is only motion. */
    setMoving(moving) {
        this.wanted = Boolean(moving);
        this.sync();
    }

    sync() {
        const run = this.wanted && !this.reducedMotion.matches && !document.hidden
            && this.bubbles.size > 0;
        if (run && !this.frame) {
            this.clampAll();
            this.last = 0;
            this.frame = requestAnimationFrame(this.tick);
        } else if (!run && this.frame) {
            cancelAnimationFrame(this.frame);
            this.frame = 0;
            // A flight does not resume minutes later, when moving is allowed again.
            for (const b of this.bubbles.values()) calm(b);
        }
    }

    has(id) { return this.bubbles.has(id); }
    ids() { return [...this.bubbles.keys()]; }

    spawn(id, { name = '', photoUrl = null, unread = false } = {}) {
        if (this.bubbles.has(id)) return;
        const w = this.layer.clientWidth || 300;
        const h = this.layer.clientHeight || 300;
        const r = BUBBLE_RADIUS;

        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'bubble bubble-enter';
        el.dataset.bubble = id;
        el.dataset.part = 'bubble';
        el.setAttribute('aria-label', name ? `Bubble: ${name}` : 'Bubble');
        el.style.width = el.style.height = `${r * 2}px`;
        const face = document.createElement('span');
        face.className = 'bubble-face';
        el.append(face);
        const label = document.createElement('span');
        label.className = 'bubble-label';
        label.textContent = name;
        el.append(label);
        this.layer.append(el);

        const b = {
            id, el, face, r,
            x: r + Math.random() * Math.max(1, w - r * 2),
            y: r + Math.random() * Math.max(1, h - r * 2),
            ...randomVelocity(),
            heading: null,
            dragging: false, moved: false, pointerId: null, startX: 0, startY: 0,
            // While held: where on the bubble it was taken, where the pointer has been, how
            // fast it is being carried sideways, and the drift it had before.
            grabX: 0, grabY: 0, trail: [], carry: 0, before: null,
        };
        this.bubbles.set(id, b);
        this.setPhoto(id, photoUrl);
        this.setUnread(id, unread);
        this.place(b);
        this.wireDrag(b);
        requestAnimationFrame(() => el.classList.remove('bubble-enter'));
        this.sync();
    }

    remove(id) {
        const b = this.bubbles.get(id);
        if (!b) return;
        this.bubbles.delete(id);
        b.dragging = false;   // taken away mid-drag: letting go of it means nothing now
        b.el.classList.add('bubble-exit');
        setTimeout(() => b.el.remove(), 220);
        this.sync();
    }

    setPhoto(id, url) {
        const b = this.bubbles.get(id);
        if (!b || !url) return;
        // Set as a property, never interpolated into markup: the URL is an object URL made
        // here, but the rule is the same everywhere.
        b.face.style.backgroundImage = `url("${String(url).replace(/"/g, '%22')}")`;
    }

    setUnread(id, unread) {
        this.bubbles.get(id)?.el.classList.toggle('is-unread', Boolean(unread));
    }

    /** Where a bubble is on screen, for anchoring its popup. */
    rectOf(id) {
        return this.bubbles.get(id)?.el.getBoundingClientRect() ?? null;
    }

    place(b) {
        b.el.style.transform = `translate3d(${(b.x - b.r).toFixed(1)}px, ${(b.y - b.r).toFixed(1)}px, 0)`;
        // The name folds out towards whichever side has room.
        b.el.classList.toggle('label-left', b.x > (this.layer.clientWidth || 0) / 2);
        // Written only when it changes: this runs for every bubble on every frame, and an
        // attribute write restyles whatever a skin hangs off it.
        const heading = headingOf(b.dragging ? b.carry : b.vx, b.heading);
        if (heading !== b.heading) {
            b.heading = heading;
            b.el.dataset.heading = heading;
        }
    }

    clampAll() {
        const w = this.layer.clientWidth;
        const h = this.layer.clientHeight;
        if (!w || !h) return;
        for (const b of this.bubbles.values()) this.place(clampBubble(b, w, h));
    }

    wireDrag(b) {
        const el = b.el;
        const mine = (event) => b.dragging && event.pointerId === b.pointerId;
        el.addEventListener('pointerdown', (event) => {
            if (event.button != null && event.button !== 0) return;
            event.preventDefault();
            // A second finger on a bubble already held, or one on its way out.
            if (b.dragging || this.bubbles.get(b.id) !== b) return;
            const rect = this.layer.getBoundingClientRect();
            b.dragging = true;
            b.moved = false;
            b.startX = event.clientX;
            b.startY = event.clientY;
            b.grabX = event.clientX - rect.left - b.x;
            b.grabY = event.clientY - rect.top - b.y;
            b.trail = [{ x: event.clientX, y: event.clientY, t: event.timeStamp }];
            b.carry = 0;
            b.before = { vx: b.vx, vy: b.vy };
            b.vx = 0; b.vy = 0;
            b.pointerId = event.pointerId;
            try { el.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
        });
        el.addEventListener('pointermove', (event) => {
            if (!mine(event)) return;
            // Let go somewhere that never told us.
            if (event.buttons === 0) { letGo(); return; }
            b.trail = b.trail.filter((s) => event.timeStamp - s.t <= THROW_WINDOW);
            b.trail.push({ x: event.clientX, y: event.clientY, t: event.timeStamp });
            const far = Math.hypot(event.clientX - b.startX, event.clientY - b.startY) > DRAG_THRESHOLD;
            if (!b.moved && far) b.moved = true;
            if (!b.moved) return;
            const rect = this.layer.getBoundingClientRect();
            b.x = event.clientX - rect.left - b.grabX;
            b.y = event.clientY - rect.top - b.grabY;
            const { vx } = pointerVelocity(b.trail, event.timeStamp);
            b.carry = Math.abs(vx) > CARRY_TURN ? vx : 0;
            this.place(clampBubble(b, rect.width, rect.height));
        });
        const release = () => {
            b.dragging = false;
            try { el.releasePointerCapture(b.pointerId); } catch { /* already released */ }
            b.pointerId = null;
        };
        el.addEventListener('pointerup', (event) => {
            if (!mine(event)) return;
            release();
            // Not moved: it was a click, and it waits there beside what it opened.
            if (!b.moved) { this.onOpen(b.id); return; }
            // Thrown only if bubbles are moving at all; put down otherwise.
            const thrown = this.frame ? throwVelocity(b.trail, event.timeStamp) : null;
            Object.assign(b, thrown ?? driftFacing(b.heading));
        });
        // Taken away rather than let go of — the system claimed the touch, or the capture was
        // lost. That is neither a click nor a throw: it carries on from wherever it got to.
        const letGo = () => {
            release();
            Object.assign(b, b.moved ? driftFacing(b.heading) : b.before);
        };
        el.addEventListener('pointercancel', (event) => { if (mine(event)) letGo(); });
        el.addEventListener('lostpointercapture', (event) => { if (mine(event)) letGo(); });
        // A theme may put a picture in here, and a picture brings the browser's own drag.
        el.addEventListener('dragstart', (event) => event.preventDefault());
        // The keyboard's way in: a focused bubble opens on Enter or Space like any button.
        el.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                this.onOpen(b.id);
            }
        });
    }

    tick(now) {
        const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0.016);
        this.last = now;
        this.acc += dt;
        const list = [...this.bubbles.values()];
        if (this.acc >= FRAME_INTERVAL || list.some(isFlying)) {
            stepBubbles(list, this.layer.clientWidth, this.layer.clientHeight, this.acc);
            for (const b of list) if (!b.dragging) this.place(b);
            this.acc = 0;
        }
        this.frame = requestAnimationFrame(this.tick);
    }

    destroy() {
        cancelAnimationFrame(this.frame);
        this.frame = 0;
        document.removeEventListener('visibilitychange', this.onVisibility);
        this.reducedMotion.removeEventListener('change', this.onVisibility);
        this.resized.disconnect();
        for (const b of this.bubbles.values()) b.el.remove();
        this.bubbles.clear();
    }
}
