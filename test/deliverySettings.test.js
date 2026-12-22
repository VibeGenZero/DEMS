const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp, httpAnswer } = require('./helpers');

const url = '/api/user/notifications/settings';
const settings = {
    frequency: 'daily', channels: { reminder: { web: true, discord: false }, registration: { web: true, discord: true } },
    timeZone: 'Europe/Berlin', nextDeliveryAt: '2026-03-29T07:00:00Z', quiet: { start: '22:00', end: '07:00' }
};

async function openProfile(reply) {
    const harness = await loadFrontendApp({ [url]: reply });
    harness.state.currentUser = { id: 'm' };
    harness.state.csrfToken = 'token';
    await harness.app.loadDeliverySettings();
    return harness;
}

test('the profile displays the next local window and submits both channel choices with CSRF', async () => {
    const { app, requests, element } = await openProfile(settings);
    assert.match(element('delivery-preview').textContent, /09:00/);
    assert.equal(element('delivery-start').value, '22:00');
    assert.equal(element('delivery-reminder-discord').checked, false);
    element('delivery-reminder-web').checked = false;
    await app.runAction('saveDeliverySettings', element('delivery-save'));
    const request = requests.find(item => item.method === 'PUT');
    assert.equal(request.headers['X-CSRF-TOKEN'], 'token');
    assert.deepEqual(JSON.parse(request.body).channels.reminder, { web: false, discord: false });
    assert.deepEqual(JSON.parse(request.body).quiet, settings.quiet);
});

test('rejects empty time ranges locally and preserves an unsaved change on a server error', async () => {
    const { app, requests, element, toasts } = await openProfile(options => options.method === 'PUT' ? httpAnswer(500, {}) : settings);
    element('delivery-start').value = '07:00';
    await app.runAction('saveDeliverySettings', element('delivery-save'));
    assert.equal(requests.filter(item => item.method === 'PUT').length, 0);
    element('delivery-start').value = '21:00';
    await app.runAction('saveDeliverySettings', element('delivery-save'));
    assert.equal(element('delivery-start').value, '21:00');
    assert.match(toasts.at(-1), /nicht gespeichert/);
});
