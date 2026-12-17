const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir, createFakeInteraction } = require('./helpers');

const dir = createTempDir('group-discord');
process.chdir(dir);
delete process.env.NODE_ENV;
Object.assign(process.env, {
    DEV_MOCK: 'true',
    DEV_SQLITE_PATH: path.join(dir, 'dev.sqlite'),
    DISCORD_GUILD_ID: '111111111111111111',
    AI_PROVIDER: 'mock',
    AI_MODEL: 'mock-1'
});
const { client, state } = require('../bot/client');
const groups = require('../bot/groups');
const chat = require('../bot/groupChat');
const { initPlugins } = require('../plugin-sdk');
const userId = '222222222222222222';
let host;
before(async () => {
    host = await initPlugins({ officialDir: path.join(__dirname, '..', 'plugins'), mockMode: true });
    state.isReady = true;
});
after(async () => {
    state.isReady = false;
    await client.destroy();
});

test('registration, slash preview, confirmation, AI scope and disable use the real host', async () => {
    assert.ok(groups.commands().find((c) => c.name === 'spielersuche'));
    const send = async (kind, customId) => {
        const i = createFakeInteraction({ kind, customId, userId, roles: [], commandName: 'spielersuche' });
        i.guildId = process.env.DISCORD_GUILD_ID;
        i.options.data = [{ name: 'spiel', type: 3, value: 'Portal' }];
        assert.equal(await groups.handleGroup(i), true);
        return i.calls.at(-1)[1];
    };
    const preview = await send('command');
    assert.match(preview.content, /Portal/);
    const created = await send('button', preview.components[0].components[0].custom_id);
    assert.match(created.content, /erstellt/);
    const [post] = await host.groupProviders()[0].provide();
    assert.deepEqual(post.members, [userId]);
    chat.track('room', 'spielesuche', post.id);
    const replies = [];
    const message = {
        author: { id: userId },
        guildId: process.env.DISCORD_GUILD_ID,
        channelId: 'room',
        content: 'Hallo',
        channel: { sendTyping: async () => {} },
        mentions: { users: { has: () => true } },
        reply: async (payload) => replies.push(payload)
    };
    client.user = { id: 'bot' };
    await chat.onMessage(message);
    assert.equal(replies.length, 0);
    await host.saveSettings('spielesuche', { rooms: true, funAi: true });
    await chat.onMessage({ ...message, author: { id: 'outsider' } });
    await chat.onMessage({ ...message, channelId: 'elsewhere' });
    assert.equal(replies.length, 0);
    await chat.onMessage(message);
    assert.equal(replies.length, 1);
    assert.match(replies[0].content, /Mock-Antwort/);
    assert.deepEqual(replies[0].allowedMentions.parse, []);
    await host.setEnabled('spielesuche', false);
    assert.deepEqual(groups.commands(), []);
    await chat.onMessage(message);
    assert.equal(replies.length, 1);
    client.user = null;
});

test('Spotlight pins only once, then restores the color and unpins', async () => {
    const calls = [];
    const board = {
        send: async () => ({ id: 'msg' }),
        messages: {
            edit: async (id, p) => calls.push(p.embeds[0].color),
            pin: async (id) => calls.push('pin ' + id),
            unpin: async (id) => calls.push('unpin ' + id)
        }
    };
    const saved = {};
    const run = (spotlight) =>
        groups.reconcile(
            { channels: { fetch: async () => board } },
            'game',
            saved,
            { channel: 'board', members: [], text: 'Portal', color: 12, spotlight },
            async () => {}
        );
    await run(false);
    await run(true);
    await run(true);
    await run(false);
    assert.deepEqual(calls, [0xf1c40f, 'pin msg', 12, 'unpin msg']);
});

test('setup reuses channels and reset never deletes an existing board', async () => {
    const { configure } = require('../bot/groupSetup');
    const cache = new Map([['existing', { id: 'existing' }]]);
    const guild = {
        id: process.env.DISCORD_GUILD_ID,
        members: { me: { id: 'bot' } },
        channels: {
            cache,
            create: async ({ name }) => {
                const item = { id: name, children: { cache: new Map() }, delete: async () => cache.delete(name) };
                cache.set(name, item);
                return item;
            }
        }
    };
    const provider = { id: 'spielesuche', settings: async () => ({ board: 'existing' }) };
    const patch = await configure(guild, provider, {});
    assert.equal(patch.panel, 'interface');
    assert.equal(cache.size, 3);
    await configure(guild, provider, {});
    assert.equal(cache.size, 3);
    await configure(guild, provider, {}, true);
    assert.deepEqual([...cache.keys()], ['existing']);
});

test('only explicit message content opt-in enables group chat history without thread sync', () => {
    const { applyGatewayOptions } = require('../bot/client');
    const { GatewayIntentBits } = require('discord.js');
    process.env.DISCORD_GROUP_CHAT_CONTENT = 'true';
    try {
        applyGatewayOptions(false);
        assert.equal(client.options.intents.has(GatewayIntentBits.MessageContent), true);
    } finally {
        delete process.env.DISCORD_GROUP_CHAT_CONTENT;
        applyGatewayOptions(false);
    }
});
