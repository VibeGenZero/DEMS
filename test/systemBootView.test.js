const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp, httpAnswer } = require('./helpers');

// Card „Boot-Screen“ in System › Server (design 2026-12-01, public/js/admin/system-boot.js)
async function openServerPanel(bootAnswer, extra = {}) {
    const harness = await loadFrontendApp({
        '/api/admin/system/settings': { settings: [] },
        '/api/admin/boot-text': bootAnswer,
        ...extra
    });
    harness.state.currentUser = { id: 'a', isAdmin: true };
    harness.state.csrfToken = 'token-1';
    await harness.app.showSystemSection('server');
    return harness;
}

test('the card shows the stored choice; the text field only for an own text', async () => {
    const custom = await openServerPanel({ mode: 'custom', customText: 'Raid' });
    assert.equal(custom.element('boot-text-mode-custom').checked, true);
    assert.equal(custom.element('boot-text-mode-dems').checked, false);
    assert.equal(custom.element('boot-text-custom').value, 'Raid');
    assert.equal(custom.element('boot-text-custom').disabled, false);

    const dems = await openServerPanel({ mode: 'dems', customText: '' });
    assert.equal(dems.element('boot-text-mode-dems').checked, true);
    assert.equal(dems.element('boot-text-custom').disabled, true);

    // Choosing „Eigener Text“ enables the field
    dems.element('boot-text-mode-dems').checked = false;
    dems.element('boot-text-mode-custom').checked = true;
    await dems.app.runAction('bootTextModeChanged', {});
    assert.equal(dems.element('boot-text-custom').disabled, false);
});

test('saving sends the choice with the CSRF token and confirms it', async () => {
    const { app, element, requests, toasts } = await openServerPanel((options) => (options.method === 'PUT'
        ? { success: true, mode: 'custom', customText: 'Raid Night HQ' }
        : { mode: 'dems', customText: '' }));
    element('boot-text-mode-dems').checked = false;
    element('boot-text-mode-custom').checked = true;
    element('boot-text-custom').value = 'Raid Night HQ';
    await app.runAction('saveBootText', {});

    const puts = requests.filter(request => request.method === 'PUT');
    assert.equal(puts.length, 1);
    assert.equal(puts[0].url, '/api/admin/boot-text');
    assert.deepEqual(JSON.parse(puts[0].body), { mode: 'custom', customText: 'Raid Night HQ' });
    assert.equal(puts[0].headers['X-CSRF-TOKEN'], 'token-1');
    assert.deepEqual(toasts, ['Boot-Screen gespeichert. Er zeigt den neuen Text beim nächsten Start.']);
});

test('a refused save shows the server message and keeps the input', async () => {
    const message = 'Der Text für den Boot-Screen darf höchstens 24 Zeichen lang sein.';
    const { app, element, toasts } = await openServerPanel((options) => (options.method === 'PUT'
        ? httpAnswer(400, { error: message })
        : { mode: 'custom', customText: 'Raid' }));
    element('boot-text-custom').value = 'x'.repeat(30);
    await app.runAction('saveBootText', {});
    assert.deepEqual(toasts, [message]);
    assert.equal(element('boot-text-custom').value, 'x'.repeat(30));
});

test('a failed load says so in the card, without a toast', async () => {
    const { element, toasts } = await openServerPanel(httpAnswer(500, { error: 'kaputt' }));
    assert.equal(element('boot-text-note').textContent, 'Die Einstellung für den Boot-Screen konnte nicht geladen werden.');
    assert.deepEqual(toasts, []);
});

test('a stored text with markup stays text', async () => {
    const { element } = await openServerPanel({ mode: 'custom', customText: '"><b>x</b>' });
    assert.equal(element('boot-text-custom').value, '"><b>x</b>');
    assert.equal(element('boot-text-card').innerHTML.includes('<b>x</b>'), false);
});
