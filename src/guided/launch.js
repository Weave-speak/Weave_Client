// What the app was opened FOR, read from its address. Pure, so it is tested.
//
// The app is opened four ways: from the setup link in Safari (`#setup=CODE`), as the newly
// added Home Screen icon (`?setup=CODE`, carried over from the page it was added from), by
// tapping a notification (`?call=…` or `?thread=…`), or plainly.

/** How long the map stays open while the app is in the background, or across a relaunch. */
export const UNLOCK_GRACE_MS = 10 * 60 * 1000;

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * A setup code as somebody might type or paste it, in the server's canonical form, or null.
 * Mirrors the server's normaliseCode: case, dashes and spaces ignored, I/L read as 1, O as 0.
 */
export function normaliseSetupCode(raw) {
    const code = String(raw ?? '').toUpperCase()
        .replace(/[\s-]/g, '')
        .replace(/[IL]/g, '1')
        .replace(/O/g, '0');
    if (code.length !== 10) return null;
    for (const ch of code) if (!ALPHABET.includes(ch)) return null;
    return code;
}

/** @param {{ hash: string, search: string }} loc */
export function launchState(loc) {
    const hash = new URLSearchParams(String(loc.hash ?? '').replace(/^#/, ''));
    const query = new URLSearchParams(String(loc.search ?? ''));
    return {
        setupCode: normaliseSetupCode(hash.get('setup') ?? query.get('setup')),
        call: query.get('call') || null,
        thread: query.get('thread') || null,
    };
}

/**
 * Whether the app opens behind the phrase.
 *
 * Not when it was opened to answer a call: somebody tapping "is calling" must reach the
 * Answer button before the caller gives up, and spelling out a phrase first would cost the
 * call. Not within the grace window of the last time it was opened, either, so flicking to
 * another app and back is not a ceremony.
 */
export function shouldLock({ launchedForCall = false, unlockedAt = 0, now = Date.now() } = {}) {
    if (launchedForCall) return false;
    return !(unlockedAt && now - unlockedAt < UNLOCK_GRACE_MS);
}
