// The native window's own colours: the background shown before the page paints, the title
// bar overlay behind the window controls, and whether the system draws its own bits light
// or dark. A skin decides them (theme/compile.js chromeOf); this checks what crosses the
// bridge, because it ends up in calls the operating system makes, not in the page.

const HEX = /^#[0-9a-f]{6}$/i;

export const DEFAULT_CHROME = Object.freeze({ scheme: 'dark', background: '#08070f', symbols: '#9691b0' });

/** Anything the renderer sent, reduced to three known-good values. Never throws. */
export function cleanChrome(input) {
    const c = input && typeof input === 'object' ? input : {};
    return {
        scheme: c.scheme === 'light' ? 'light' : 'dark',
        background: HEX.test(c.background ?? '') ? c.background.toLowerCase() : DEFAULT_CHROME.background,
        symbols: HEX.test(c.symbols ?? '') ? c.symbols.toLowerCase() : DEFAULT_CHROME.symbols,
    };
}
