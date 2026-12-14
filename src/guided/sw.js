// The guided app's service worker: the part of the app that runs while it is closed.
//
// Its whole job is the lock screen. A push arrives (a message, a ring, a missed call, or the
// cancel of a ring), it becomes a notification, and a tap opens the app at the right place.
// iOS gives a Home Screen app no other way to make the phone react while it is closed, and
// revokes the subscription of one that receives pushes without showing anything — so every
// push shows something, even one this worker does not recognise.
//
// Deliberately holds no token and makes no request: there is nothing here worth stealing,
// and iOS shows no action buttons on web notifications, so there is nothing to decline from.

import { notificationFor, launchQuery } from './notification.js';

/* global self, clients */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
    let payload = null;
    try { payload = event.data?.json() ?? null; } catch { payload = null; }
    event.waitUntil(handle(payload));
});

async function handle(payload) {
    const result = notificationFor(payload);

    if (result?.close) {
        const open = await self.registration.getNotifications({ tag: result.close });
        open.forEach((n) => n.close());
        // A cancel still has to show something on iOS; a quiet one that replaces nothing
        // but is gone at once is the least it can be.
        if (!open.length) {
            await self.registration.showNotification('Call ended', { tag: result.close, silent: true });
            const shown = await self.registration.getNotifications({ tag: result.close });
            shown.forEach((n) => n.close());
        }
        return;
    }

    if (result?.show) {
        const { title, options } = result.show;
        return self.registration.showNotification(title, {
            icon: 'icon-192.png',
            badge: 'icon-192.png',
            ...options,
        });
    }

    return self.registration.showNotification('Weave', { body: 'Something new on the map', tag: 'fallback' });
}

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const query = launchQuery(event.notification.data ?? {});
    const scope = self.registration.scope;
    event.waitUntil((async () => {
        const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
        const open = windows.find((w) => w.url.startsWith(scope));
        if (open) {
            // Already running: tell it what was tapped rather than reloading it mid-thought.
            open.postMessage({ type: 'open', query });
            return open.focus();
        }
        return clients.openWindow(scope + query);
    })());
});
