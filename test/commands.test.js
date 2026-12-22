const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');

const member = { id: 'm', isAdmin: false };
const fakeLinks = ['admin', 'home', 'profile', 'website/editor', 'p/gone'].map(hash => ({
    hash: '#' + hash, visible: true, label: hash, section: hash.split('/')[0] + '-section'
}));

test('even forged member favorites do not expose admin, unavailable plugins or website links', async () => {
    const { app, state, localStorage } = await loadFrontendApp({});
    state.currentUser = member;
    localStorage.setItem('dems_pins_m', JSON.stringify(['admin', 'website/editor', 'p/gone', 'profile', 'system', 'foreign']));
    const results = app.commandTargets(fakeLinks);
    assert.deepEqual(Array.from(results.filter(row => row.pinned), row => row.id), ['profile']);
    assert.ok(!results.some(row => ['admin', 'website/editor', 'p/gone', 'system'].includes(row.id)));
    state.currentUser = { id: 'a', isAdmin: true };
    assert.equal(app.commandTargets(fakeLinks).find(row => row.id === 'admin').pinned, false);
    state.currentUser = null;
    assert.equal(app.commandTargets(fakeLinks).length, 0);
});

test('the shortcut stays out of text fields and composition events', async () => {
    const { app } = await loadFrontendApp({});
    for (const tagName of ['INPUT', 'SELECT', 'TEXTAREA']) {
        assert.equal(app.isCommandShortcut({ key: 'k', ctrlKey: true, target: { tagName } }), false);
    }
    assert.equal(app.isCommandShortcut({ key: 'K', metaKey: true, target: { isContentEditable: true } }), false);
    assert.equal(app.isCommandShortcut({ key: 'k', ctrlKey: true, isComposing: true }), false);
    assert.equal(app.isCommandShortcut({ key: 'K', metaKey: true }), true);
    assert.equal(app.isCommandShortcut({ key: 'k', ctrlKey: true }), true);
});

test('pinned targets follow current plugin availability and never use stored labels', async () => {
    const { app, state, localStorage } = await loadFrontendApp({});
    state.currentUser = member;
    app.mountPluginModule({ id: 'test', name: 'Test' }, { register(ui) {
        ui.addPage({ access: 'member', title: 'Test', tab: { label: 'Test', icon: 'bi-grid' }, render() {} });
    } });
    localStorage.setItem('dems_pins_m', JSON.stringify(['p/test']));
    const links = [{ hash: '#p/test', label: 'Test', visible: true }];
    const read = () => app.commandTargets(links).find(row => row.id === 'p/test');
    assert.equal(read().pinned, true);
    app.setPluginPageEnabled('test', false);
    assert.equal(read(), undefined);
    app.setPluginPageEnabled('test', true);
    assert.equal(read().pinned, true);
    state.currentUser = { ...member, privacyRequired: true };
    assert.equal(read(), undefined);
});
