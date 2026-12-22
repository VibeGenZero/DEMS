const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp, httpAnswer, isHidden } = require('./helpers');

const endpoint = '/api/admin/permission-roles';
const config = {
    version: 3,
    roles: [
        { id: 'editor', name: 'Redaktion', permissions: ['news.edit'], discordRoleIds: ['a'] },
        { id: 'web', name: 'Webteam', permissions: ['site.edit', 'news.edit'], discordRoleIds: ['b', 'gone'] }
    ],
    permissions: [{ key: 'news.edit', label: 'Neuigkeiten bearbeiten' }, { key: 'site.edit', label: 'Website bearbeiten' }],
    templates: [{ name: 'Redakteur', permissions: ['news.edit'], discordRoleIds: [] }],
    discordRoles: [{ id: 'a', name: 'Mitglied' }, { id: 'b', name: 'Raid <Team>' }]
};

async function open(answer = structuredClone(config)) {
    const harness = await loadFrontendApp({ [endpoint]: answer, '/api/admin/system/settings': { settings: [] } });
    harness.state.currentUser = { id: 'admin', isAdmin: true };
    harness.state.csrfToken = 'token';
    await harness.app.showSystemSection('roles');
    return harness;
}

test('permission preview unions mapped Discord roles and removes only the deselected contribution', async () => {
    const { app, element } = await open();
    assert.equal(isHidden(element('system-panel-roles')), false);
    const toggle = (value, checked) => app.runAction('previewDiscordRole', { value, checked });
    const preview = () => element('roles-effective').innerHTML;
    await toggle('a', true);
    await toggle('b', true);
    assert.equal(preview().match(/Neuigkeiten bearbeiten/g).length, 1);
    assert.match(preview(), /Website bearbeiten/);
    await toggle('b', false);
    assert.match(preview(), /Neuigkeiten bearbeiten/);
    assert.doesNotMatch(preview(), /Website bearbeiten/);
    assert.deepEqual([...app.dirtyCategories()], []);
    assert.match(element('roles-editor').innerHTML, /Fehlt.*gone/);
    assert.doesNotMatch(element('roles-editor').innerHTML, /<Team>/);
});

test('mapping the final available Discord role focuses its removal button instead of a disabled list', async () => {
    const { app, element } = await open();
    await app.runAction('mapPermissionRole', { id: 'roles-map-0', value: 'b', dataset: { index: '0' } });
    const assigned = element('roles-unmap-0-b');
    assert.equal(assigned?.calls.at(-1)?.[0], 'focus');
});

test('a stale version preserves the draft and the mark across category changes', async () => {
    const { app, requests, element, toasts } = await open(options =>
        options.method === 'PUT' ? httpAnswer(409, { error: 'Neue Version verfügbar.' }) : structuredClone(config));
    const name = element('roles-name-0');
    name.dataset.index = '0';
    name.value = 'Neuer Name';
    await app.runAction('renamePermissionRole', name);
    await app.showSystemSection('privacy');
    await app.showSystemSection('roles');
    await app.runAction('savePermissionRoles', {});
    assert.equal(requests.filter(req => req.method === 'GET' && req.url === endpoint).length, 1);
    const sent = requests.find(req => req.method === 'PUT');
    assert.equal(sent.headers['X-CSRF-TOKEN'], 'token');
    assert.deepEqual(JSON.parse(sent.body), { version: 3, roles: [{ ...config.roles[0], name: 'Neuer Name' }, config.roles[1]] });
    assert.deepEqual([...app.dirtyCategories()], ['roles']);
    assert.equal(element('roles-save').disabled, false);
    assert.ok(toasts.includes('Neue Version verfügbar.'));
});

test('restoring the same grants and Discord roles clears the mark regardless of order', async () => {
    const { app, element } = await open();
    const dataset = { index: '1', discord: 'b' };
    const grants = checked => app.runAction('setPermissionKey', { dataset, value: 'site.edit', checked });
    await grants(false);
    assert.deepEqual([...app.dirtyCategories()], ['roles']);
    await grants(true);
    assert.deepEqual([...app.dirtyCategories()], []);
    await app.runAction('unmapPermissionRole', { dataset });
    assert.equal(element('roles-save').disabled, false);
    await app.runAction('mapPermissionRole', { dataset, value: 'b', id: 'roles-map-1' });
    assert.equal(element('roles-save').disabled, true);
});

test('retrying unrelated system settings keeps the discard guard for an edited role', async () => {
    let attempts = 0;
    const { app, state } = await loadFrontendApp({
        [endpoint]: structuredClone(config),
        '/api/admin/system/settings': () => ++attempts === 1 ? httpAnswer(500, {}) : { settings: [] }
    });
    state.currentUser = { id: 'admin', isAdmin: true };
    await app.showSystemSection('roles');
    await app.runAction('addPermissionRole', {});
    await app.showSystemSection('overview');
    assert.equal(attempts, 2);
    assert.deepEqual([...app.dirtyCategories()], ['roles']);
});

test('new roles start unassigned and invalid names focus the field without sending', async () => {
    const { app, requests, element } = await open();
    element('roles-template').value = '';
    await app.runAction('addPermissionRole', {});
    await app.runAction('savePermissionRoles', {});
    const name = element('roles-name-2');
    assert.equal(name.getAttribute('aria-invalid'), 'true');
    assert.equal(name.calls.at(-1)[0], 'focus');
    assert.equal(requests.some(req => req.method === 'PUT'), false);
});

test('a failed role lookup has a retry action that recovers in place', async () => {
    let attempts = 0;
    const { app, element } = await open(() => ++attempts === 1 ? httpAnswer(500, {}) : config);
    assert.match(element('roles-editor').innerHTML, /Erneut versuchen/);
    await app.runAction('reloadPermissionRoles', {});
    assert.match(element('roles-editor').innerHTML, /Webteam/);
});
