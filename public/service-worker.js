/** Only immutable, public fallback assets. Never store navigations, tokens, API or plugin responses. */
const PREFIX = 'dems-public-';
const CACHE = PREFIX + '4.0-2';
const ASSETS = ['/offline.html', '/offline.js', '/js/core/offline-store.js', '/css/tokens.css', '/css/offline.css', '/logo.svg'];

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)));
});

self.addEventListener('activate', event => {
    event.waitUntil(caches.keys().then(keys => Promise.all(keys
        .filter(key => key.startsWith(PREFIX) && key !== CACHE)
        .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('message', event => {
    if (event.data?.type === 'DEMS_UPDATE') event.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin || url.search) return;
    if (request.mode === 'navigate' && ['/', '/index.html'].includes(url.pathname)) {
        event.respondWith(fetch(request).catch(async () => (await caches.open(CACHE)).match('/offline.html')));
    } else if (ASSETS.includes(url.pathname)) {
        event.respondWith(fetch(request).catch(async () => (await caches.open(CACHE)).match(url.pathname)));
    }
});

// A notification carries only two opaque references. Never accept a URL,
// title or body from the provider. A changed login invalidates both actions.
async function resolveMessage(data) {
    if (typeof data?.id !== 'string' || typeof data?.grant !== 'string' || !/^[0-9a-f]{64}$/.test(data.id) ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(data.grant)) return null;
    const response = await fetch('/api/user/push/' + data.id, {
        credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { 'X-DEMS-Device': data.grant }
    });
    return response.ok ? response.json() : null;
}

function localTarget(target) {
    const { type, id } = target || {};
    if (typeof type !== 'string' || typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return '/#inbox';
    const routes = {
        event: 'event/' + id, poll: 'poll/' + id, plugin: 'p/' + id, news: 'community/' + id,
        game: 'p/spielesuche', profile: ['directory', 'groups'].includes(id) ? id : 'profile'
    };
    return '/#' + (Object.hasOwn(routes, type) ? routes[type] : 'inbox');
}

self.addEventListener('push', event => {
    event.waitUntil((async () => {
        try {
            const payload = event.data?.json();
            if (!await resolveMessage(payload)) return;
            const { id, grant } = payload;
            await self.registration.showNotification('DEMS', {
                body: 'Du hast neue Nachrichten im Posteingang.', tag: 'dems-notice-' + id, data: { id, grant }
            });
        } catch { /* Do not show personal data when offline or signed out. */ }
    })());
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil((async () => {
        try {
            const message = await resolveMessage(event.notification.data);
            if (message) await self.clients.openWindow(localTarget(message.target));
        } catch { /* An unverifiable destination stays closed. */ }
    })());
});
