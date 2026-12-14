// Home Screen icons for the guided phone app.
//
// iOS will not use an SVG for a Home Screen icon, so these are PNGs — generated rather than
// committed as opaque binaries, like the installer art beside this script, so the picture is
// changed by editing numbers. Parchment, a red wax seal, and a pair of footprints pressed
// into the wax. Drawn by hand here; nothing traced from anywhere.
//
//   node scripts/make-guided-icons.mjs

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'guided', 'public');

const PAPER = [239, 224, 189];
const PAPER_EDGE = [184, 146, 87];
const SEAL = [140, 29, 24];
const SEAL_HI = [184, 53, 44];
const SEAL_LO = [94, 16, 12];
const PRESS = [70, 10, 8];

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * Math.max(0, Math.min(1, t)));

/** A bare footprint in a unit space — ball, arch, heel and five toes; true when inside. */
function inFoot(x, y) {
    // The ball of the foot, wide; the arch narrowing to the heel; the heel, round.
    const ball = (x ** 2) / 0.2 + ((y + 0.15) ** 2) / 0.3;
    const arch = ((x + 0.06) ** 2) / 0.07 + ((y - 0.35) ** 2) / 0.22;
    const heel = ((x + 0.04) ** 2) / 0.1 + ((y - 0.72) ** 2) / 0.09;
    if (ball <= 1 || arch <= 1 || heel <= 1) return true;
    // Toes along the front, biggest first, curving away.
    const toes = [[-0.2, -0.82, 0.13], [0.02, -0.9, 0.1], [0.19, -0.84, 0.085], [0.32, -0.72, 0.075], [0.42, -0.57, 0.065]];
    return toes.some(([tx, ty, tr]) => (x - tx) ** 2 + (y - ty) ** 2 <= tr ** 2);
}

/** The colour at a point, with (u, v) in 0..1 across the icon. */
function colourAt(u, v) {
    // Parchment, darkening toward the corners.
    const dx = u - 0.5;
    const dy = v - 0.5;
    const r = Math.hypot(dx, dy);
    const grain = (Math.sin(u * 91.7 + v * 13.1) * Math.sin(v * 77.3 - u * 5.9)) * 0.04;
    let c = mix(PAPER, PAPER_EDGE, (r - 0.32) * 1.6 + grain);

    // The seal: a disc with a soft rim and a light from the upper left.
    const sr = 0.33;
    if (r < sr + 0.02) {
        const rim = Math.max(0, (r - sr * 0.86) / (sr * 0.14));
        const light = (-dx - dy) * 1.3;
        let seal = mix(SEAL, light > 0 ? SEAL_HI : SEAL_LO, Math.abs(light));
        seal = mix(seal, SEAL_LO, rim * 0.6);
        // Two footprints pressed in, one a step ahead of the other, turned slightly apart.
        const prints = [[-0.085, 0.06, -0.22], [0.085, -0.06, 0.18]];
        for (const [ox, oy, angle] of prints) {
            const px = (dx - ox) / 0.11;
            const py = (dy - oy) / 0.11;
            const cx = px * Math.cos(angle) + py * Math.sin(angle);
            const cy = -px * Math.sin(angle) + py * Math.cos(angle);
            if (inFoot(cx, cy)) seal = mix(seal, PRESS, 0.75);
        }
        const edge = Math.min(1, Math.max(0, (sr + 0.02 - r) / 0.02));
        c = mix(c, seal, edge);
    }
    return c;
}

function crc32(buf) {
    let c;
    const table = crc32.table ??= Array.from({ length: 256 }, (_, n) => {
        c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
    let crc = 0xffffffff;
    for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
}

/** An opaque RGB PNG, supersampled 3×3 so the edges are smooth. */
function writePng(path, size) {
    const raw = Buffer.alloc((size * 3 + 1) * size);
    const S = 3;
    for (let y = 0; y < size; y++) {
        raw[y * (size * 3 + 1)] = 0;   // no filter
        for (let x = 0; x < size; x++) {
            let acc = [0, 0, 0];
            for (let sy = 0; sy < S; sy++) {
                for (let sx = 0; sx < S; sx++) {
                    const c = colourAt((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size);
                    acc = acc.map((v, i) => v + c[i]);
                }
            }
            const at = y * (size * 3 + 1) + 1 + x * 3;
            for (let i = 0; i < 3; i++) raw[at + i] = Math.round(acc[i] / (S * S));
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;   // bit depth
    ihdr[9] = 2;   // RGB
    writeFileSync(path, Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]));
}

mkdirSync(OUT, { recursive: true });
for (const [name, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
    writePng(join(OUT, name), size);
    console.log(`wrote ${name} (${size}×${size})`);
}
