---
id: community-app
title: Installation, offline dates and browser push
type: module
tags: [pwa, offline, push, sessions, notifications, profile]
sources: [routes/communityApp.js, routes/offlineEvents.js, routes/webPush.js, utils/webPush.js, utils/pushTransport.js, utils/sessionStore.js, utils/notificationDelivery.js, utils/inbox.js, public/manifest.webmanifest, public/service-worker.js, public/offline.html, public/offline.js, public/css/offline.css, public/js/core/community-app.js, public/js/core/offline-store.js, public/js/pages/browser-push.js, test/webPush.test.js, test/pushWorker.test.js, e2e/communityApp.spec.js, e2e/browserPush.spec.js]
part_of: [architecture]
depends_on: [auth-session, routes-user, site-editor]
see_also: [frontend-app, configuration, api-index, data-model]
---
# The community app

> TL;DR: Visitors can install the public shell. Members opt into a short-lived personal schedule and browser push independently on each device. The inbox and website work without storage, operating system permission or an install prompt.

## Installation and updates

A secure context with service workers enables `startCommunityApp()` after consent. The browser controls installability. Store the `beforeinstallprompt` event only until the user chooses installation or the app is installed. No repeated prompts. The manifest uses stable root scope and ID, `/#home` as the start URL and two local shortcut URLs. `routes/communityApp.js` runs before session creation. It resolves the server name and reads only published, explicitly public logo or favicon media. Sharp produces real 192 and 512 pixel PNGs. The standard logo also works without branding. The revision changes icon URLs independently of app identity.

The service worker handles same-origin GET requests only. A navigation to `/` or `/index.html` without a query tries the network and falls back to the read-only offline document on a network failure. Only the six named public assets in `ASSETS` can enter a `dems-public-` cache. The normal application document, session responses, media, plugins, user data and API responses never enter that cache. Increment the cache suffix when fallback assets change. A waiting worker is offered on the profile. The button requests activation and leaves all open fields and the current page intact. A normal navigation uses the new version.

## Personal date snapshot

The profile switch is off by default. Explicitly private or hidden events are excluded. `GET /api/user/offline-events` reads the member's active upcoming participations. It exposes at most 30 entries with title, start, end and the viewer's own status, plus a fetch time and expiry. The browser rebuilds this allow-list before writing `dems_offline_v1`. The snapshot is unencrypted browser storage. Use a personal device and avoid shared computers. A readable `dems-browser` marker contains only an account-scoped device reference. No endpoint authenticates with it.

Both projections replace links in event titles with a neutral label. Older snapshots are rewritten with only the allowed fields when read. The store rejects corrupted data, inverted timestamps, a different or missing marker, a changed account, expiry and durations over six hours. The server bounds expiry by the login lifetime. Logout and session cleanup erase the snapshot. Offline screens show the timestamp and no write operations. On reconnect verify the session before refreshing. A disconnected browser cannot learn of remote revocation until it reconnects, changes login or the local copy expires. The offline fallback checks expiry every 30 seconds.

## Browser push flow

1. Browser and server support enable a profile button. Only an explicit click may request permission. At startup, query the push manager only for a server-side registration with granted permission. A missing grant or subscription still removes the stale entry. The API accepts a strict subscription from a supported provider. `PersistentSessionStore.withCurrent` serializes opt-in against logout and remote revocation. No endpoint sends the private key, full subscription or raw session id back to the UI.
2. Only a newly created inbox record can queue delivery. Snapshot grant IDs, the member's Web category and the next allowed local delivery window. A scheduled pass every 30 seconds checks current consent, unread state, digest settings, expiration, revoked grants and plugin access. A single neutral message groups due entries for each device. The claim is persisted before network I/O. Unknown outcomes are not replayed. A permanent 404 or 410 deletes that subscription. The original inbox content remains available.
3. The worker receives only an opaque notification ID and grant. Before showing a neutral notification and again on click it requests `GET /api/user/push/:id` with the signed-in session and `X-DEMS-Device`. The server resolves the live resource and checks its visibility. The worker checks the opaque ID and grant as strings and builds a same-origin route from a small allow-list. Malformed target objects fall back to the inbox. A deleted, read or unauthorized message opens nothing.
4. An explicit opt-out deletes the grant and unsubscribes at the browser. Session destruction erases the grant in the same transaction. Account deletion and user reset erase queue entries as well. Disaster recovery excludes subscriptions, pending deliveries and sessions, and clears previously active runtime data on restore.

Use the [configuration guide](../ops/configuration.md) for operator keys. Mock mode creates a temporary key pair and performs no outbound deliveries. Automated tests use injected transports and a fake browser permission prompt. A real device and provider require explicit operator configuration.
