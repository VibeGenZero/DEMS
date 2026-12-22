const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');

process.env.SQLITE_PATH = path.join(createTempDir('permissions'), 'test.sqlite');
for (const key of Object.keys(process.env)) {
    if (key === 'DATABASE_URL' || key.startsWith('PG')) delete process.env[key];
}

const { db, doc, setDoc } = require('../firebaseAdmin');
const { resolvePermissions } = require('../utils/permissions');
const { requirePermission, createRoleRefresh } = require('../middleware/auth');

const roles = [
    { discordRoleIds: ['editor'], permissions: ['news.edit', 'news.edit', 'admin'] },
    { discordRoleIds: ['designer', 'web'], permissions: ['site.design', 'news.edit'] },
    { discordRoleIds: ['other'], permissions: ['site.edit'] }
];

test('only matching Discord roles contribute known keys, without duplicates or admin rights', () => {
    const member = Object.freeze({ id: 'm', isAdmin: false, roles: ['editor'] });
    assert.deepEqual(resolvePermissions(member, roles), ['news.edit']);
    assert.deepEqual(resolvePermissions({ ...member, roles: ['web', 'editor'] }, roles), ['news.edit', 'site.design']);
    assert.deepEqual(resolvePermissions({ ...member, roles: ['web'] }, roles), ['news.edit', 'site.design']);
});

test('missing or malformed role assignments, stale keys and invalid identities grant nothing', () => {
    const member = { id: 'm', roles: ['editor'], permissions: ['site.edit'], isAdmin: 'false' };
    assert.deepEqual(resolvePermissions(member), []);
    assert.deepEqual(resolvePermissions(member, {}), []);
    assert.deepEqual(resolvePermissions(member, [
        null, { discordRoleIds: 'editor', permissions: ['news.edit'] },
        { discordRoleIds: ['editor'], permissions: 'news.edit' }
    ]), []);
    assert.deepEqual(resolvePermissions({ ...member, roles: 'editor' }, roles), []);
    assert.deepEqual(resolvePermissions({ ...member, id: '' }, roles), []);
    assert.deepEqual(resolvePermissions(null, roles), []);
});

async function check(guard, user) {
    const res = {
        status(code) { this.statusCode = code; return this; },
        json(body) { this.error = body.error; }
    };
    await guard({ session: { user } }, res, () => { res.allowed = true; });
    if (res.allowed) {
        assert.equal(res.statusCode, undefined);
        return 200;
    }
    assert.ok(res.error);
    return res.statusCode;
}

test('requirePermission distinguishes missing login, missing right and admin access; unknown keys stay denied', async () => {
    const edit = requirePermission('news.edit');
    const admin = { id: 'a', isAdmin: true };
    assert.equal(await check(edit), 401);
    assert.equal(await check(edit, { id: 'm', roles: ['editor'], permissions: ['news.edit'] }), 403);
    assert.equal(await check(edit, admin), 200);
    assert.equal(await check(requirePermission('admin'), admin), 403);
});

test('the next permission check reflects removed Discord roles and changed assignments', async () => {
    const config = doc(db, 'permissionRoles', 'config');
    await setDoc(config, { roles });
    const design = requirePermission('site.design');
    const edit = requirePermission('news.edit');
    const member = { id: 'm', roles: ['editor', 'designer'], isAdmin: false };
    assert.equal(await check(design, member), 200);
    assert.equal(await check(requirePermission('site.edit'), member), 403);
    const refresh = createRoleRefresh({
        fetchMemberRoleIds: async () => ({ isMember: true, roleIds: ['editor'] }),
        getAdminRoleId: () => 'admin'
    });
    await refresh({ session: { user: member } }, {}, () => {});
    assert.equal(await check(design, member), 403);
    assert.equal(await check(edit, member), 200);
    await setDoc(config, { roles: [] });
    assert.equal(await check(edit, member), 403);
});
