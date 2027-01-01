// Slash commands: /roll, /flip, and whatever else the server offers.
//
// The server keeps them as their own message type rather than as text it inspects on the
// way past, so a command works on a voice-only server and its result is never mistaken for
// somebody typing the same words by hand. This side decides which lines ARE commands, and
// offers the list as you type a slash. Pure, like mentions.js beside it — the popover
// itself is wired in index.js.
//
// Only a name the server actually advertised is a command. "/shrug" on a server without a
// shrug, or a path somebody pasted, is a message, and is sent as one: refusing to send it
// would be a strange way to fail at something nobody asked for.

/** The server takes at most this many arguments and ignores the rest. */
const MAX_ARGS = 4;

const knownName = (name, commands) =>
    commands.some((c) => String(c.name).toLowerCase() === name);

/**
 * Whether a composed line is a command, and which.
 *
 * Returns { command, args } or null. A doubled slash is the way out — "//roll" is sent as
 * the text "/roll", the same escape every chat program with commands has settled on.
 */
export function parseCommand(body, commands = []) {
    const text = String(body ?? '').trim();
    if (!text.startsWith('/') || text.startsWith('//')) return null;
    const [head, ...rest] = text.slice(1).split(/\s+/);
    const name = head.toLowerCase();
    if (!name || !knownName(name, commands)) return null;
    return { command: name, args: rest.filter(Boolean).slice(0, MAX_ARGS) };
}

/**
 * The command name being typed, if the caret is still inside it.
 *
 * Only at the very start of the composer: a slash in the middle of a sentence is a
 * fraction or a path. Once a space follows the name the choice is made and the offer
 * withdraws, so the arguments are typed in peace.
 */
export function commandQuery(text, caret) {
    const upTo = String(text ?? '').slice(0, caret ?? 0);
    if (!upTo.startsWith('/') || upTo.startsWith('//')) return null;
    const query = upTo.slice(1);
    if (/\s/.test(query)) return null;
    return { query };
}

/**
 * The commands a query could mean. A name typed out in full offers nothing, so that Enter
 * after "/flip" sends it instead of completing it to itself.
 */
export function matchCommands(query, commands = []) {
    const q = String(query ?? '').toLowerCase();
    const hits = commands.filter((c) => String(c.name).toLowerCase().startsWith(q));
    if (hits.length === 1 && String(hits[0].name).toLowerCase() === q) return [];
    return hits;
}

/** Replace what has been typed of the name with the whole name and a space for arguments. */
export function completeCommand(text, caret, name) {
    const after = String(text ?? '').slice(caret ?? 0).replace(/^\S*/, '');
    const head = `/${name} `;
    return { text: head + after.replace(/^\s+/, ''), caret: head.length };
}

/**
 * A result, as a line in the timeline.
 *
 * Shaped like the "started streaming" lines rather than like a message: it is something
 * that happened in the room, said by the server on the person's behalf, and it must not
 * look like they typed it.
 */
export function resultItem(frame) {
    const who = frame.by?.displayName || frame.by?.username || 'Someone';
    return {
        kind: 'system',
        id: `cmd-${frame.command}-${frame.by?.cid ?? 'x'}-${frame.at}`,
        icon: 'dice',
        who,
        text: String(frame.text ?? ''),
        createdAt: Number(frame.at) || Date.now(),
    };
}

/**
 * A refusal, as a line only the person who typed it sees.
 *
 * The server sends usage errors to the sender alone — broadcasting somebody's typo is
 * noise — so this is minted locally and never leaves this machine. A refused administrator
 * verb is the same kind of line with a different icon (room/moderation-refusal.js).
 */
export function refusalItem(message, at = Date.now(), icon = 'dice') {
    return {
        kind: 'system',
        id: `cmd-error-${at}`,
        icon,
        who: '',
        text: String(message ?? 'That command did not work.'),
        createdAt: at,
        local: true,
    };
}

/**
 * The error codes that answer a command. The server's error frame does not say which
 * request it refuses, so a refusal is matched to a command by code and by being recent.
 * `unknown_type` is the module having been switched off since the list was fetched.
 */
export const COMMAND_REFUSALS = new Set([
    'bad_usage', 'unknown_command', 'disabled', 'not_joined', 'no_channel', 'text_not_allowed',
    'unknown_type', 'nobody_there', 'too_soon',
]);

// ── snowballs ──────────────────────────────────────────────────────────────
//
// /snowball is the client's own command, not one of the server's list: it is offered only
// while the skin on screen has the snowball effect. The server passes a throw on to the
// person named and is told nothing about themes; THEIR client plays it only if its own skin
// has the effect too. So neither the server nor the thrower learns who has which theme, and
// the thrower's line says what it takes to land rather than claiming a hit.

export const SNOWBALL = Object.freeze({
    name: 'snowball',
    usage: '/snowball @name',
    describe: 'Throw a snowball at somebody\'s screen.',
});

/** What follows /snowball on a composed line, without the @; or null if it is another line. */
export function snowballAim(body) {
    const m = /^\/snowball(?:\s+([\s\S]*))?$/i.exec(String(body ?? '').trim());
    return m ? (m[1] ?? '').trim().replace(/^@/, '').trim() : null;
}

/**
 * Who a name means, as { person } or { error }.
 *
 * The name on screen first, spaces and all, and the username after it, since that is what
 * picking somebody from the @ list puts there. Two people may share a display name; nobody
 * shares a username, so that is the way to tell them apart.
 */
export function snowballTarget(aim, people = []) {
    if (!aim) return { error: 'Say who to throw it at, for example /snowball @name.' };
    const want = aim.toLowerCase();
    const called = (key) => people.filter((p) => String(p[key] ?? '').toLowerCase() === want);
    const shown = called('displayName');
    if (shown.length > 1) return { error: `More than one person is called ${aim}. Use their username instead.` };
    const person = shown[0] ?? called('username')[0];
    if (!person) return { error: `There is nobody called ${aim} here.` };
    if (person.presence === 'offline') return { error: `${person.displayName || person.username} is not online.` };
    return { person };
}

/** A throw, as a line only the two people in it ever see: `who` did `text`. */
export function snowballItem(who, text, at = Date.now()) {
    return { kind: 'system', id: `snowball-${at}-${Math.random().toString(36).slice(2, 8)}`, icon: 'snowball', who, text, createdAt: at, local: true };
}
