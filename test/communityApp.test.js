const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const fs = require('node:fs');
const { REPO_ROOT, loadFrontendModules } = require('./helpers');

test('offline storage accepts exactly four fields per event and expires on a different device, logout or timeout', async () => {
    const file = path.join(REPO_ROOT, 'public/js/core/offline-store.js');
    const storage = new Map();
    const localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
    const reference = 'a'.repeat(32);
    const context = vm.createContext({ localStorage, document: { cookie: 'dems-browser=' + reference } });
    context.window = context;
    const api = (await loadFrontendModules(file, context)).get('offline-store.js');
    const now = Date.now();
    const event = { title: '<Team>', startDate: new Date(now + 600000).toISOString(), endDate: '', status: 'accepted' };
    const data = { asOf: new Date(now).toISOString(), expiresAt: new Date(now + 3600000).toISOString(),
        events: [{ ...event, token: 'secret', participants: ['marie'], checkinCode: '12345' }] };
    assert.equal(api.storeOffline(reference, data), true);
    assert.deepEqual(JSON.parse(JSON.stringify(api.readOffline().events)), [event]);
    assert.doesNotMatch([...storage.values()].join(), /secret|participants|checkinCode/);
    const unsafe = { ...event, title: 'Probe https://test.invalid/?token=secret /calendar/secret.ics #checkin/secret' };
    assert.equal(api.storeOffline(reference, { ...data, events: [unsafe] }), true);
    assert.equal(api.readOffline().events[0].title, 'Probe [Link] [Link] [Link]');
    assert.doesNotMatch([...storage.values()].join(), /secret/);
    const key = 'dems_offline_v1';
    storage.set(key, JSON.stringify({ ...data, reference, events: [{ ...unsafe, privateField: 'secret' }] }));
    assert.equal(api.readOffline().events[0].title, 'Probe [Link] [Link] [Link]');
    assert.doesNotMatch(storage.get(key), /secret|privateField/);
    const invalid = { ...data, asOf: new Date(now + 60000).toISOString(), expiresAt: new Date(now + 10000).toISOString() };
    assert.equal(api.storeOffline(reference, invalid), false);
    context.document.cookie = 'dems-browser=' + 'b'.repeat(32);
    assert.equal(api.readOffline(), null);
    assert.equal(storage.size, 0);
    context.document.cookie = 'dems-browser=' + reference;
    api.storeOffline(reference, data);
    assert.equal(api.readOffline(now + 3600001), null);
    assert.equal(storage.size, 0);
    api.storeOffline(reference, data);
    context.document.cookie = '';
    assert.equal(api.readOffline(), null);
    assert.equal(storage.size, 0);
    context.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    assert.equal(api.readOffline(), null);
    assert.equal(api.storeOffline(reference, data), false);
});

test('service worker skips all protected URLs and removes only its own obsolete assets', async () => {
    const listeners = {};
    let assets;
    const removed = [];
    const scope = {
        location: { origin: 'https://test.invalid' }, clients: { claim() {} },
        addEventListener(name, handler) { listeners[name] = handler; }
    };
    const cache = { addAll(paths) { assets = paths; } };
    const caches = { open: async () => cache, keys: async () => ['other-site', 'dems-public-old'], delete: async key => removed.push(key) };
    const code = fs.readFileSync(path.join(REPO_ROOT, 'public/service-worker.js'), 'utf8');
    vm.runInNewContext(code, { URL, self: scope, caches });
    let job;
    listeners.install({ waitUntil(task) { job = task; } });
    await job;
    assert.ok(assets.includes('/offline.html'));
    for (const asset of assets) {
        assert.match(asset, /^\/(js\/core\/offline-store\.js|offline\.(js|html)|css\/(offline|tokens)\.css|logo\.svg)$/);
        assert.ok(fs.existsSync(path.join(REPO_ROOT, 'public', asset)));
    }
    listeners.activate({ waitUntil(task) { job = task; } });
    await job;
    assert.deepEqual(removed, ['dems-public-old']);
    for (const url of ['/api/user/profile', '/auth/me', '/auth/discord', '/api/admin/events', '/calendar/k.ics',
        '/?code=private', '/plugins/foo/client.js', '/api/site/media/abc', '/admin', 'https://else.invalid/offline.html']) {
        listeners.fetch({ request: { url: new URL(url, scope.location.origin).href, mode: 'navigate', method: 'GET' },
            respondWith() { assert.fail(url); } });
    }
});
