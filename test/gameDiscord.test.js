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
    await require('../plugin-sdk/state').writeSettings('spielesuche', { board: '120000000000000009', panel: '120000000000000010' });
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
        i.options.data = [{ name: 'starten', type: 1, options: [{ name: 'spiel', type: 3, value: 'Portal' }] }];
        assert.equal(await groups.handleGroup(i), true);
        return i.calls.at(-1)[1];
    };
    const preview = await send('command');
    assert.match(preview.content, /Portal/);
    const created = await send('button', preview.components[0].components[0].custom_id);
    assert.match(created.content, /erstellt/);
    assert.match(created.content, /\/runde verwalten/);
    const [post] = await host.groupProviders()[0].provide();
    assert.deepEqual(post.members, [userId]);
    const manage = await send('button', 'group:spielesuche:manage:' + post.id);
    assert.match(manage.content, /Portal verwalten/);
    const close = manage.components[0].components.find(b => b.label === 'Runde beenden');
    const question = await send('button', close.custom_id);
    assert.match(question.content, /für alle beenden/);
    await send('button', question.components[0].components[0].custom_id);
    assert.equal((await host.groupProviders()[0].provide())[0].id, post.id);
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

test('a fresh Discord permission read respects channel overrides and rechecks after a repair', async (t) => {
    const { checkDiscordPermissions } = require('../bot/permissionCheck');
    const { ChannelType, PermissionsBitField } = require('discord.js');
    const id = process.env.DISCORD_GUILD_ID;
    const original = client.guilds.cache.get(id);
    t.after(() => original ? client.guilds.cache.set(id, original) : client.guilds.cache.delete(id));
    const me = { permissions: new PermissionsBitField(PermissionsBitField.All), roles: { highest: { position: 9 } } };
    const local = new PermissionsBitField(PermissionsBitField.All).remove('Administrator', 'SendMessages');
    const board = { type: ChannelType.GuildText, name: 'board', permissionsFor: member => member === me ? local : null };
    client.guilds.cache.set(id, {
        id, roles: { fetch: async () => new Map() },
        members: { fetchMe: async () => me },
        channels: { fetch: async () => new Map([['room', board]]) }
    });
    const read = () => checkDiscordPermissions({ announceChannelId: 'room' });
    assert.ok((await read()).checks.some(c => c.level === 'error' && c.missing.includes('SendMessages')));
    local.add('SendMessages');
    assert.ok((await read()).checks.every(c => c.level === 'ok'));
});

test('a Discord denial identifies the blocked action once and clears after a successful retry', async (t) => {
    const guildId = process.env.DISCORD_GUILD_ID;
    const board = {
        name: 'spielesuche',
        send: async () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013 }); }
    };
    const guild = { id: guildId, channels: { cache: new Map([['board', board]]), fetch: async () => board } };
    const original = client.guilds.cache.get(guildId);
    client.guilds.cache.set(guildId, guild);
    t.after(() => original ? client.guilds.cache.set(guildId, original) : client.guilds.cache.delete(guildId));
    t.mock.method(host, 'groupProviders', () => [{
        id: 'spielesuche', provide: async () => [{ id: 'probe', channel: 'board', members: [], text: 'Probe' }]
    }]);
    t.mock.method(require('../bot/commands'), 'registerSlashCommands', async () => {});
    const log = t.mock.method(console, 'warn', () => {});
    await groups.syncGroups();
    await groups.syncGroups();
    assert.equal(log.mock.callCount(), 1);
    const [failure] = groups.permissionFailures(guildId);
    assert.match(failure.title, /veröffentlichen.*#spielesuche/);
    assert.match(failure.detail, /Nachrichten senden/);
    assert.deepEqual(groups.permissionFailures('elsewhere'), []);
    board.send = async () => ({ id: 'posted' });
    await groups.syncGroups();
    assert.deepEqual(groups.permissionFailures(guildId), []);
});

test('Discord setup checks creation rights before creating a partial set of channels', async () => {
    const { configure } = require('../bot/groupSetup');
    const guild = {
        id: process.env.DISCORD_GUILD_ID,
        members: { me: { id: 'bot', permissions: { has: key => key !== 'ManageChannels' } } },
        channels: { cache: new Map(), create: async () => assert.fail('unexpected channel creation') }
    };
    const provider = { id: 'spielesuche', settings: async () => ({}) };
    await assert.rejects(configure(guild, provider, {}), /Kanäle verwalten.*System/);
});

test('setup reuses channels and reset never deletes an existing board', async () => {
    const { configure } = require('../bot/groupSetup');
    const cache = new Map([['existing', { id: 'existing', type: 0 }]]);
    const guild = {
        id: process.env.DISCORD_GUILD_ID,
        members: { me: { id: 'bot', permissions: { has: () => true } } },
        channels: {
            cache,
            create: async ({ name }) => {
                const item = { id: name, type: name === 'Spielersuche' ? 4 : 0, children: { cache: new Map() }, delete: async () => cache.delete(name) };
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

test('the game interface separates catalog ranges and preserves preset indices', () => {
    const { announcement } = require('../bot/groupInteractions');
    const payload = announcement({ id: 'panel', plugin: 'spielesuche', panel: ['Valorant', 'Among Us', 'Minecraft'], board: '111111111111111111', privateRooms: true });
    assert.match(payload.embeds[0].title, /Interface/);
    assert.match(JSON.stringify(payload.embeds), /<#111111111111111111>/);
    assert.equal(payload.components.length, 3);
    const second = payload.components[1].components[0];
    assert.match(second.placeholder, /N.*Z/);
    assert.equal(second.options[0].value, '0');
    assert.doesNotMatch(JSON.stringify(payload), /premium/i);
});

test('closing a game keeps the original message with a grey summary and disabled actions', async () => {
    const calls = [];
    const board = {
        send: async body => { calls.push(body); return { id: 'post' }; },
        messages: { edit: async (id, body) => calls.push(body), pin: async () => {}, unpin: async () => calls.push('unpin') }
    };
    const game = { id: 'demo', plugin: 'spielesuche', channel: 'board', game: 'Portal', size: 2, platform: 'PC',
        host: userId, members: [userId], note: 'Koop', shop: 'https://store.steampowered.com/', spotlight: true,
        start: new Date().toISOString(), end: new Date(Date.now() + 60000).toISOString() };
    let saved = {};
    const run = group => groups.reconcile({ channels: { fetch: async () => board } }, 'demo', structuredClone(saved), group, value => { saved = structuredClone(value); });
    await run(game);
    const live = calls[0].embeds[0];
    assert.match(live.title, /Portal/);
    assert.ok(live.fields.some(f => f.name.includes('Teilnehmer') && f.value.includes(userId)));
    assert.ok(live.fields.some(f => f.value.includes('Zum Shop')));
    await run(null);
    const closed = calls[1];
    assert.equal(calls.at(-1), 'unpin');
    assert.match(closed.embeds[0].title, /beendet/);
    assert.match(closed.embeds[0].description, /PC/);
    assert.doesNotMatch(closed.embeds[0].description, /Platz frei/);
    assert.equal(closed.components[0].components.every(b => b.disabled), true);
    assert.deepEqual(closed.allowedMentions.parse, []);
});

test('automatic setup keeps manual category permissions and recovers after a partial create', async () => {
    const { configure } = require('../bot/groupSetup');
    const cache = new Map([['private', { type: 4 }]]);
    const calls = [];
    const guild = { id: process.env.DISCORD_GUILD_ID, members: { me: { id: 'bot', permissions: { has: () => true } } },
        channels: { cache, create: async options => {
            calls.push(options);
            if (calls.length === 2) throw new Error('test interruption');
            const channel = { id: options.name, type: options.type };
            cache.set(channel.id, channel);
            return channel;
        } } };
    const provider = { id: 'spielesuche', settings: async () => ({ category: 'private' }) };
    await assert.rejects(configure(guild, provider, {}), /interruption/);
    const patch = await configure(guild, provider, {});
    assert.equal(patch.board, 'spielersuchen');
    assert.equal(patch.panel, 'interface');
    assert.equal(calls.length, 3);
    assert.ok(calls.every(c => c.parent === 'private' && !c.permissionOverwrites));
});

test('large catalogs and full teams respect Discord component and field limits', () => {
    const { announcement } = require('../bot/groupInteractions');
    const panel = Array.from({ length: 100 }, (_, i) => (i === 0 ? 'Z' : 'A') + i);
    const menus = announcement({ panel, plugin: 'spielesuche' }).components.slice(0, -1);
    assert.equal(menus.length, 4);
    assert.ok(menus.every(r => r.components[0].options.length <= 25));
    assert.equal(new Set(menus.flatMap(r => r.components[0].options.map(o => o.value))).size, 100);
    const members = Array.from({ length: 50 }, (_, i) => '123456789012345678' + String(i).padStart(2, '0'));
    const round = announcement({ game: 'Test', host: members[0], members, size: 50, scheduled: true, note: 'Modus: Koop · Erfahrung: Profi · Ziel: Sieg' });
    assert.equal(round.components[0].components[0].disabled, true);
    const fields = round.embeds[0].fields;
    assert.ok(fields.every(f => f.value.length <= 1024));
    assert.ok(members.every(id => fields.some(f => f.value.includes(id))));
    assert.ok(fields.some(f => f.name === 'Ziel' && f.value === 'Sieg'));
});

test('reset clears the required channel settings and turns the plugin off', async () => {
    await host.setEnabled('spielesuche', true);
    await host.resetGroupSettings('spielesuche');
    assert.equal(host.isEnabled('spielesuche'), false);
    await assert.rejects(host.setEnabled('spielesuche', true), /Pflichtfeld/);
    await require('../plugin-sdk/state').writeSettings('spielesuche', { board: userId, panel: userId });
    await assert.rejects(host.setEnabled('spielesuche', true), /verschiedene Kanäle/);
});

test('public posts and shared controls keep destructive actions private', () => {
    const { announcement, controls } = require('../bot/groupInteractions');
    const game = { id: 'id', game: 'Portal', plugin: 'spielesuche', host: userId, members: [userId], size: 2,
        report: true, end: new Date(Date.now()+60000).toISOString() };
    const board = announcement(game);
    assert.deepEqual(board.components[0].components.map(b => b.label), ['Ich bin dabei', 'Verlassen', 'Melden']);
    assert.equal(JSON.stringify(board.embeds).split('Portal').length, 2);
    const room = controls(game, null);
    assert.match(JSON.stringify(room), /Runde verwalten/);
    assert.doesNotMatch(JSON.stringify(room), /Beenden|:kick:|:close:/);
});

test('one reminder per deadline, delayed chat deletion across restarts and occupied voice protection', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const messages = [], deleted = [];
    const room = { send: async body => { messages.push(body); return { id: 'msg' }; }, messages: { edit: async () => {}, delete: async () => {} } };
    const voice = { id: 'voice', members: new Map([['1', { displayName: 'Player' }]]) };
    const cache = new Map([['text', room], ['voice', voice]]);
    const guild = { id: 'guild', members: { me: { id: 'bot' } }, channels: { cache, fetch: async id => cache.get(id), delete: async id => deleted.push(id) } };
    const game = { id: 'id', plugin: 'spielesuche', host: userId, game: 'Portal', members: [userId], size: 2,
        rooms: true, end: new Date(Date.now()+600000).toISOString(), chatGrace: 5 };
    let saved = { textId: 'text', voiceId: 'voice', members: userId };
    const run = group => groups.reconcile(guild, 'key', structuredClone(saved), group, value => { saved=structuredClone(value); });
    await run(game);
    await run(game);
    assert.equal(messages.filter(m => /10 Minuten/.test(m.content)).length, 1);
    assert.equal(await run(null), false);
    t.mock.timers.tick(299999);
    await run(null);
    assert.deepEqual(deleted, []);
    t.mock.timers.tick(1);
    assert.equal(await run(null), false);
    assert.deepEqual(deleted, ['text']);
    voice.members.clear();
    assert.equal(await run(null), true);
    assert.deepEqual(deleted, ['text','voice']);
});

test('room permission errors still allow the public board to reflect the roster', async () => {
    let posted;
    const guild = { id: 'guild', members: { me: { id: 'bot' } }, channels: {
        cache: new Map(),
        create: async () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013 }); },
        fetch: async () => ({ send: async body => { posted = body; return { id: 'post' }; } })
    } };
    const game = { channel: 'board', id: 'game', plugin: 'spielesuche', host: userId, game: 'Portal', members: [userId], size: 2, rooms: true };
    await assert.rejects(groups.reconcile(guild, 'key', {}, game, async () => {}), { code: 50013 });
    assert.equal(posted.embeds[0].title, 'Portal');
});

test('a Discord join receives a private channel link only in the deferred reply', async () => {
    const { handle } = require('../bot/groupInteractions');
    const interaction = createFakeInteraction({ kind: 'button', customId: 'group:spielesuche:join:game', userId, roles: [] });
    interaction.guildId = process.env.DISCORD_GUILD_ID;
    const provider = { id: 'spielesuche', provide: async () => ({ text: 'Du bist dabei.', roomFor: 'game' }) };
    await handle(interaction, () => [provider], async () => {}, async (plugin, game, user) => {
        assert.deepEqual([plugin, game, user], ['spielesuche', 'game', userId]);
        return '123456789012345678';
    });
    assert.equal(interaction.calls[0][1].flags, require('discord.js').MessageFlags.Ephemeral);
    assert.match(interaction.calls.at(-1)[1].content, /<#123456789012345678>/);
});

test('slash commands pass subcommand groups and open modals before deferring', async () => {
    const { handle } = require('../bot/groupInteractions');
    const inputs = [];
    const provider = { id: 'spielesuche', commands: [{ name: 'spielprofil' }, { name: 'spielersuche' }],
        provide: async input => { inputs.push(input); return 'ok'; } };
    const slash = (commandName, data) => {
        const i = createFakeInteraction({ kind: 'command', userId, roles: [], commandName });
        i.guildId = process.env.DISCORD_GUILD_ID;
        i.options.data = data;
        return i;
    };
    const alarm = slash('spielprofil', [{ name: 'alarm', type: 2, options: [{ name: 'hinzufügen', type: 1, options: [{ name: 'spiel', type: 3, value: 'Portal' }] }] }]);
    await handle(alarm, () => [provider], async () => {}, async () => null);
    assert.equal(inputs[0].command, 'spielprofil');
    assert.deepEqual(inputs[0].options, { group: 'alarm', sub: 'hinzufügen', spiel: 'Portal' });
    for (const [command, sub, title] of [['spielersuche', 'melden', /melden/], ['spielprofil', 'gamertags', /Gamertags/]]) {
        const i = slash(command, [{ name: sub, type: 1, options: [] }]);
        await handle(i, () => [provider], async () => {}, async () => null);
        assert.equal(i.calls[0][0], 'showModal');
        assert.match(i.calls[0][1].title, title);
    }
    assert.equal(inputs.length, 1);
});
