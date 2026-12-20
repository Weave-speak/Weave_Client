// One colour per person, derived from their name.
//
// Deterministic on purpose: everybody sees the same person in the same colour, on every
// client, with nothing stored and nothing to synchronise. The server never sends a colour.
//
// This is the identity hash the live server has used since the beginning. Changing it would
// recolour everyone the crew has learned to recognise at a glance, so it is kept verbatim.

import { canvasTheme } from '../theme/canvas.js';

/** A hue in [0, 360) for a username. Stable across clients, sessions and reinstalls. */
export function userHue(name) {
    const u = String(name ?? '');
    let h = 0;
    for (let i = 0; i < u.length; i++) h = (h * 31 + u.charCodeAt(i)) & 0xffff;
    return h % 360;
}

/**
 * The avatar fill. Darker and less saturated than a strand, so white initials stay legible.
 *
 * On a light skin the same hue is a touch brighter and more saturated, so a face does not
 * read as a dark hole on a pale page — still dark enough for white initials. The hue never
 * changes with the skin: that is the part people recognise.
 */
export const avatarColour = (name) => (canvasTheme.scheme === 'light'
    ? `hsl(${userHue(name)}, 62%, 46%)`
    : `hsl(${userHue(name)}, 55%, 40%)`);
