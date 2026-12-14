// The passphrase that opens the map, and the one that closes it.
//
// A flourish, not a lock: the phrases are famous and the account behind them is what keeps
// the app to one conversation (see the server's core/guided). So matching is forgiving on
// purpose — a ten-year-old dictating to a phone gets "I'm" for "I am", stray punctuation, a
// dropped "that", and the occasional misheard word, and none of that should keep her out.

export const OPEN_PHRASE = 'I solemnly swear that I am up to no good';
export const CLOSE_PHRASE = 'Mischief managed';

/** Lower case, words only, contractions spelled out: what is compared. */
export function normalisePhrase(text) {
    return String(text ?? '')
        .toLowerCase()
        .replace(/[’‘`]/g, "'")
        .replace(/\bi'm\b/g, 'i am')
        .replace(/\bim\b/g, 'i am')
        .replace(/[^a-z\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Edit distance between two short strings. The phrases are under fifty characters. */
export function distance(a, b) {
    if (a === b) return 0;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i += 1) {
        const row = [i];
        for (let j = 1; j <= b.length; j += 1) {
            row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        prev = row;
    }
    return prev[b.length];
}

/** Close enough: one slip per dozen letters, never zero tolerance. */
const close = (said, target) => distance(said, target) <= Math.max(1, Math.floor(target.length / 12));

const OPEN_FORMS = [normalisePhrase(OPEN_PHRASE), normalisePhrase(OPEN_PHRASE.replace(' that', ''))];
const CLOSE_FORM = normalisePhrase(CLOSE_PHRASE);

/** Does this open the map? Typed or heard. */
export function opens(text) {
    const said = normalisePhrase(text);
    if (!said) return false;
    return OPEN_FORMS.some((form) => close(said, form));
}

/** Does this close it again? */
export function closes(text) {
    const said = normalisePhrase(text);
    return Boolean(said) && close(said, CLOSE_FORM);
}
