const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./communityExtensionsFixture');
const { createContext } = require('../plugin-sdk/context');
const { createDiscordApi } = require('../plugin-sdk/discord');

test('role choices are read only and strip managed roles and extra metadata', async () => {
    const guildRoles = async () => [{ id: 'm', name: 'managed', managed: true }, { id: 'a', name: 'Team', color: 255, extra: true }];
    const none = createDiscordApi({ permissions: [], guildRoles });
    await assert.rejects(async () => none.roleOptions(), /roles:read/);
    const api = createDiscordApi({ permissions: ['roles:read'], guildRoles });
    assert.deepEqual(await api.roleOptions(), [{ id: 'a', name: 'Team', color: '#0000ff' }]);
    await assert.rejects(async () => api.addRole('any', 'a'), /discord:roles/);
    await assert.rejects(async () => api.removeRole('any', 'a'), /discord:roles/);
});

function forms(permissions = ['forms:validate']) {
    return createContext({ entry: { id: 'test', manifest: { permissions, settings: [] } }, host: {} }).forms;
}
test('plugin forms reject ambiguous labels and keep the shared answer types and limits', () => {
    const fields = [{ type: 'text', label: 'Spiel', required: true }, { type: 'checkbox', label: 'Ja', required: true }];
    assert.throws(() => forms([]).validate(fields), /forms:validate/);
    const api = forms();
    assert.deepEqual(api.validate(fields).fields, fields);
    for (const label of ['  spiel ', 'Spiel', '  ', '__proto__', 'constructor', 'prototype', 'toString', 'valueOf']) {
        assert.throws(() => api.validate([...fields, { label, required: false, type: 'text' }]), { status: 400 });
    }
    for (const answers of [{ Spiel: 'ok', Ja: 'true' }, { Spiel: '  ', Ja: true }, null]) {
        assert.throws(() => api.validate(fields, answers), { status: 400 });
    }
    assert.deepEqual(api.validate(fields, { Spiel: 'A'.repeat(2200), Ja: true, extra: 'x' }).answers,
        { Spiel: 'A'.repeat(2000), Ja: true });
});
