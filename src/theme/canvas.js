// What the canvases draw in, as the active skin says.
//
// One shared, mutable object rather than a parameter threaded through three renderers: the
// loom, the room's background and the sign-in strings all read it, and a skin change has to
// reach all three at once without restarting an animation. Reading a property inside a draw
// costs nothing worth measuring; rebuilding a renderer costs a visible second of stillness.
//
// The defaults are the built-in look, and are what every test of a renderer sees.

export const CANVAS_DEFAULTS = Object.freeze({
    warpHue: 37,      // --gold-rgb: 224 163 62 — the warp threads
    webHue: 258,      // --accent: #8b5cf6 — the web between speakers
    lightness: 0,     // added to every strand's lightness: a light skin needs darker strings
    loom: 'on',       // the strings beside the people in your room
    background: 'on', // the strands behind the conversation
    scene: 'strands', // what those strands are: 'strands', or 'snow-globe' (ui/snow-globe.js)
    scheme: 'dark',   // whether the page behind everything is dark or light
});

export const canvasTheme = { ...CANVAS_DEFAULTS };

/** Take a skin's canvas settings; anything it did not say falls back to the default. */
export function setCanvasTheme(c = {}) {
    canvasTheme.warpHue = Number.isInteger(c.warpHue) ? c.warpHue : CANVAS_DEFAULTS.warpHue;
    canvasTheme.webHue = Number.isInteger(c.webHue) ? c.webHue : CANVAS_DEFAULTS.webHue;
    canvasTheme.lightness = Number.isInteger(c.lightness) ? c.lightness : 0;
    canvasTheme.loom = c.loom === 'off' ? 'off' : 'on';
    canvasTheme.background = c.background === 'off' ? 'off' : 'on';
    canvasTheme.scene = c.scene === 'snow-globe' ? 'snow-globe' : 'strands';
    canvasTheme.scheme = c.scheme === 'light' ? 'light' : 'dark';
}

export const resetCanvasTheme = () => setCanvasTheme({});

/** A lightness after the skin's shift, kept inside what hsl() can mean. */
export const shade = (l) => Math.max(0, Math.min(100, l + canvasTheme.lightness));
