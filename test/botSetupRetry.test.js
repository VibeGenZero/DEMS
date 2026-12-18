const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Client, Events } = require('discord.js');
const { createTempDir } = require('./helpers');

const tmp = createTempDir('bot-setup-retry');
process.chdir(tmp);
for (const key of Object.keys(process.env)) {
    if (['DATABASE_URL', 'DEV_MOCK', 'NODE_ENV'].includes(key) || key.startsWith('PG') || key.startsWith('DISCORD_'))
        delete process.env[key];
}
process.env.SQLITE_PATH = path.join(tmp, 'setup.sqlite');

// Keep the real client lifecycle and guild helpers, without posting commands or presence to Discord.
require('../bot/commands').registerSlashCommands = async () => {};
require('../bot/settings').applyBotSettings = async () => {};
require('../bot/groups').syncGroups = async () => {};
const bot = require('../bot');
after(() => bot.client.destroy());

test('a corrected server ID can be checked after a successful login on the wrong guild', async (t) => {
    const guildId = '234567890123456789';
    const attempts = new Set();
    t.mock.method(Client.prototype, 'login', async function () {
        // A gateway that has already become ready does not emit ClientReady a second time.
        if (attempts.has(this)) return;
        attempts.add(this);
        this.user = { id: '123456789012345678', tag: 'test' };
        this.guilds.fetch = async id => id === guildId ? { name: 'Testgilde' } : null;
        this.emit(Events.ClientReady, this);
    });
    process.env.DISCORD_GUILD_ID = '345678901234567890';
    assert.equal((await bot.restartBot('fake', { timeoutMs: 100 })).ok, true);
    const first = bot.client;
    process.env.DISCORD_GUILD_ID = guildId;
    assert.equal((await bot.restartBot('fake', { timeoutMs: 100 })).ok, true);
    assert.notEqual(bot.client, first);
    assert.equal(await bot.getGuildName(guildId), 'Testgilde');
    assert.equal(bot.client.listenerCount(Events.InteractionCreate), 1);
});

test('a login that never settles times out and late ready events cannot revive the failed attempt', async (t) => {
    const { state } = require('../bot/client');
    let pending;
    t.mock.method(Client.prototype, 'login', function () {
        pending = this;
        return new Promise(() => {});
    });
    const result = await bot.restartBot('fake', { timeoutMs: 20 });
    assert.deepEqual(result, { ok: false, error: 'timeout' });
    pending.emit(Events.ClientReady, pending);
    assert.equal(state.isReady, false);
    assert.equal(pending.listenerCount(Events.ClientReady), 0);
});
