const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');

// A blocked storage (private mode, blocked site data) must not stop the boot (review of 2026-12-01)
test('the boot starts with a storage that throws', async () => {
    const { fire, requests } = await loadFrontendApp({}, { storage: 'throws' });
    assert.doesNotThrow(() => fire('DOMContentLoaded'));
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.ok(requests.some(request => request.url === '/api/server-info'), 'the boot screen asked for its text');
});

test('finishLoading shows the app with a storage that throws', async () => {
    const { app, element } = await loadFrontendApp({}, { storage: 'throws' });
    await app.finishLoading().catch(() => {});
    assert.equal(element('app').style.display, 'block');
});
