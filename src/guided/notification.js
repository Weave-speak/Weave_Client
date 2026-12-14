// What a push becomes on the lock screen. Pure, so the service worker and the tests share it.
//
// The server's payloads are documented in Weave_Server docs/push.md: `ring`, `ring_cancel`
// and `missed` for calls, `message` for DMs. Each becomes one notification, or — for a
// cancel — an instruction to take one down. Tags make a newer notification REPLACE an
// older one about the same thing: a burst of messages is one banner, not ten, and a ring
// is replaced by its own missed call.

/** The name to show for whoever sent it. */
const nameOf = (from) => from?.displayName || from?.username || 'Someone';

/**
 * @param {object} push  the decrypted payload
 * @returns {{ show: { title, options } } | { close: string } | null}
 *   `show`: a notification to show; `close`: the tag of one to take down; null: nothing
 *   recognisable. iOS revokes a subscription that receives pushes without showing anything,
 *   so the service worker shows a plain fallback for null rather than staying silent.
 */
export function notificationFor(push) {
    if (!push || typeof push !== 'object') return null;
    const who = nameOf(push.from);

    switch (push.kind) {
        case 'message':
            return {
                show: {
                    title: who,
                    options: {
                        body: push.preview || 'Sent you a message',
                        tag: `thread:${push.threadId}`,
                        data: { open: 'thread', threadId: push.threadId },
                    },
                },
            };
        case 'ring':
            return {
                show: {
                    title: `${who} is calling`,
                    options: {
                        body: 'Tap to answer',
                        tag: `call:${push.callId}`,
                        // Stays up until it is acted on, where the platform allows that.
                        requireInteraction: true,
                        data: { open: 'call', threadId: push.call?.threadId ?? null, callId: push.callId },
                    },
                },
            };
        case 'missed':
            return {
                show: {
                    title: `Missed call from ${who}`,
                    options: {
                        body: 'Tap to open',
                        tag: `call:${push.callId}`,
                        data: { open: 'thread', threadId: push.call?.threadId ?? null },
                    },
                },
            };
        case 'ring_cancel':
            return { close: `call:${push.callId}` };
        default:
            return null;
    }
}

/** Where the app should open for a tapped notification, as a query string for the app URL. */
export function launchQuery(data = {}) {
    const q = new URLSearchParams();
    if (data.open === 'call') q.set('call', data.callId ?? '1');
    if (data.threadId) q.set('thread', data.threadId);
    const s = q.toString();
    return s ? `?${s}` : '';
}
