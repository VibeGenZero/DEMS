const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');
const { ROLE_ID, ROLES } = require('../dev/mockGuild');

process.env.SQLITE_PATH = path.join(createTempDir('delegation'), 'test.sqlite');
delete process.env.DATABASE_URL;
delete process.env.PGHOST;
process.env.DISCORD_ADMIN_ROLE_ID = ROLE_ID.ADMIN;
const { db, doc, setDoc } = require('../firebaseAdmin');
const { getPermissionRoles, savePermissionRoles } = require('../utils/permissionRoles');
const { PERMISSION_KEYS, getEffectivePermissions } = require('../utils/permissions');

const editor = { name: 'Redaktion', permissions: ['news.edit'], discordRoleIds: [ROLE_ID.MEMBER] };

test('seven editable templates start without grants and the admin role stays separate', async () => {
    const config = await getPermissionRoles(ROLES);
    assert.deepEqual(config.roles, []);
    assert.equal(config.version, 0);
    assert.deepEqual(config.templates.map(item => item.name),
        ['Eventmanager', 'Moderator', 'Redakteur', 'Designer', 'Spielleiter', 'Auswerter', 'Support']);
    assert.deepEqual(config.permissions.map(item => item.key), PERMISSION_KEYS);
    for (const template of config.templates) {
        assert.ok(template.permissions.length);
        assert.ok(template.permissions.every(key => PERMISSION_KEYS.includes(key)));
        assert.deepEqual(template.discordRoleIds, []);
    }
    assert.ok(!config.discordRoles.some(role => role.id === ROLE_ID.ADMIN));
});

test('invalid role lists, unknown keys and duplicate names or IDs are refused without writes', async () => {
    for (const changes of [
        { roles: null }, { roles: [null] }, { version: '0' }, { version: undefined },
        { roles: [editor, { ...editor, name: ' REDAKTION ' }] },
        { roles: [{ ...editor, id: 'one' }, { ...editor, name: 'Andere', id: 'one' }] },
        ...[{ name: 'a'.repeat(81) }, { permissions: ['isAdmin'] }, { permissions: 'news.edit' },
            { discordRoleIds: [ROLE_ID.ADMIN] }, { discordRoleIds: ['123'] }, { discordRoleIds: ROLE_ID.MEMBER }]
            .map(change => ({ roles: [{ ...editor, ...change }] }))
    ]) {
        await assert.rejects(savePermissionRoles({ version: 0, roles: [editor], ...changes }, ROLES, 'admin'), { status: 400 });
    }
    assert.equal((await getPermissionRoles(ROLES)).version, 0);
});

test('the editor keeps missing Discord assignments visible, removable and isolated from new roles', async () => {
    const config = doc(db, 'permissionRoles', 'config');
    await setDoc(config, { roles: [editor] });
    const missing = await getPermissionRoles([]);
    assert.ok(missing.roles[0].id);
    assert.deepEqual(missing.roles[0].discordRoleIds, [ROLE_ID.MEMBER]);
    const renamed = { ...missing.roles[0], name: ' Redaktionsteam ', isAdmin: true, permissions: ['news.edit', 'news.edit'] };
    const saved = await savePermissionRoles({ version: 0, roles: [renamed] }, [], 'a');
    assert.deepEqual(saved.roles, [{ ...editor, name: 'Redaktionsteam', id: missing.roles[0].id }]);
    await assert.rejects(savePermissionRoles({ version: 1, roles: [editor] }, [], 'a'), { status: 400 });
    await savePermissionRoles({ version: 1, roles: [{ ...renamed, discordRoleIds: [] }] }, [], 'a');
    assert.deepEqual(await getEffectivePermissions({ id: 'm', roles: [ROLE_ID.MEMBER] }), []);
});
