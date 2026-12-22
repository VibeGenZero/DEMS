const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');
const root = createTempDir('config-transfer');
process.chdir(root);
process.env.SQLITE_PATH = path.join(root, 'test.sqlite');
delete process.env.PGHOST;
delete process.env.DATABASE_URL;
const config = require('../utils/systemConfig');
const { exportConfig, planConfigImport, applyConfigImport } = require('../utils/configTransfer');
const env = { DISCORD_THREAD_SYNC: 'true', DISCORD_BOT_TOKEN: 'never-export', SESSION_SECRET: 'not-portable' };
const discord = {
    getGuildChannels: async () => [{ id: '110000000000000011', type: 'text' }, { id: '110000000000000012', type: 'voice' }],
    getGuildCategories: async () => [{ id: '110000000000000021' }]
};
const options = { env, discord, by: 'admin' };
const document = values => ({ format: 'dems.settings', version: 1, values });
test.before(async () => {
    await config.loadSystemConfig({ env });
    await config.saveSystemValues({ SERVER_NAME: 'Verein', DISCORD_CLIENT_SECRET: 'never-export', ADMIN_RESET_PASSWORD: 'private' }, options);
});

test('export is an explicit portable set, and importing the same document is a write-free operation', async () => {
    const data = exportConfig(options);
    assert.deepEqual(data, document({
        SERVER_NAME: 'Verein', TIMEZONE: '', DISCORD_THREAD_SYNC: 'true',
        DISCORD_ANNOUNCE_CHANNEL_ID: '', DISCORD_EVENT_CATEGORY_ID: ''
    }));
    const preview = await planConfigImport(data, options);
    assert.deepEqual(preview.errors, []);
    assert.deepEqual(preview.changes, []);
    assert.deepEqual(preview.locked, ['DISCORD_THREAD_SYNC']);
    assert.equal(preview.ticket, null);
    assert.doesNotMatch(JSON.stringify(preview), /never-export|private/);
});

test('unknown keys, locked changes, wrong versions, invalid values and unavailable Discord targets invalidate the entire file', async () => {
    for (const data of [
        { ...document({}), version: 2 }, { ...document({}), bad: 1 }, document({ DISCORD_CLIENT_SECRET: 'attacker' }),
        document({ SERVER_NAME: 'Neu', DISCORD_THREAD_SYNC: '' }), document({ SERVER_NAME: ['xyz'] }),
        document({ TIMEZONE: 'Mars/Base' }), document({ DISCORD_THREAD_SYNC: 'maybe' }),
        document({ DISCORD_ANNOUNCE_CHANNEL_ID: '110000000000000012' }),
        document({ DISCORD_EVENT_CATEGORY_ID: '110000000000000011' }), document({ SESSION_SECRET: 'a' })
    ]) {
        const plan = await planConfigImport(data, options);
        assert.ok(plan.errors.length);
        assert.equal(plan.ticket, null);
        await assert.rejects(applyConfigImport(data, plan.ticket, options), { status: 400 });
        assert.equal(env.SERVER_NAME, 'Verein');
    }
});

test('a preview binds the reviewed changes to one starting state even while saving ordinary settings', async () => {
    const data = document({ SERVER_NAME: 'Neues Team', DISCORD_EVENT_CATEGORY_ID: '110000000000000021' });
    const first = await planConfigImport(data, options);
    assert.equal(first.changes.length, 2);
    assert.equal(env.SERVER_NAME, 'Verein');
    await assert.rejects(applyConfigImport(document({ SERVER_NAME: 'Anders' }), first.ticket, options), { status: 409 });
    const updated = config.saveSystemValues({ TIMEZONE: 'Europe/Berlin' }, options);
    await assert.rejects(applyConfigImport(data, first.ticket, options), { status: 409 });
    await updated;
    assert.equal(env.SERVER_NAME, 'Verein');
    const next = await planConfigImport(data, options);
    const results = await Promise.allSettled([applyConfigImport(data, next.ticket, options), applyConfigImport(data, next.ticket, options)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(env.SERVER_NAME, 'Neues Team');
    assert.equal(env.DISCORD_EVENT_CATEGORY_ID, '110000000000000021');
    assert.equal(env.DISCORD_CLIENT_SECRET, 'never-export');
});
