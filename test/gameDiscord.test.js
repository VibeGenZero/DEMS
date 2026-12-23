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
const { MessageFlags } = require('discord.js');
const { countComponents, textLength, MESSAGE_COMPONENTS_MAX, MESSAGE_TEXT_MAX } = require('../bot/layout');
const views = require('../bot/groupViews');
function walk(components, out = []) {
    for (const c of components || []) {
        out.push(c);
        walk(c.components, out);
        if (c.accessory) out.push(c.accessory);
    }
    return out;
}
const textOf = payload => walk(payload.components).filter(c => c.type === 10).map(c => c.content).join('\n');
const buttonsOf = payload => walk(payload.components).filter(c => c.type === 2);
const containerOf = payload => payload.components.find(c => c.type === 17);
function assertV2(payload) {
    assert.ok(payload.flags & MessageFlags.IsComponentsV2, 'Components V2 flag');
    assert.equal(payload.content ?? null, null);
    assert.equal((payload.embeds || []).length, 0);
    assert.ok(countComponents(payload) <= MESSAGE_COMPONENTS_MAX, 'at most 40 components');
    assert.ok(textLength(payload) <= MESSAGE_TEXT_MAX, 'at most 4000 characters');
}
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

test('a stale round left behind during downtime cannot be converted after the 24-hour source window', async () => {
    const { db, doc, setDoc, deleteDoc } = require('../firebaseAdmin');
    const { gameDraft } = require('../plugin-sdk/gameSources');
    const ref = doc(db, 'plugin:spielesuche:games', 'expired');
    await setDoc(ref, { game: 'Vorbei', host: userId, end: new Date(Date.now() - 25 * 3600000).toISOString() });
    try {
        assert.equal(await gameDraft(userId, 'expired'), null);
    } finally { await deleteDoc(ref); }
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
    assertV2(preview);
    assert.match(textOf(preview), /Portal/);
    const created = await send('button', buttonsOf(preview).find(b => b.label === 'Veröffentlichen').custom_id);
    assertV2(created);
    assert.match(textOf(created), /Runde veröffentlicht/);
    const [post] = await host.groupProviders()[0].provide();
    assert.ok(buttonsOf(created).some(b => b.label === 'Verwalten' && b.custom_id === 'group:spielesuche:manage:' + post.id));
    // No board channel in this setup: the answer has no jump link yet.
    assert.equal(buttonsOf(created).some(b => b.label === 'Zum Post'), false);
    assert.deepEqual(post.members, [userId]);
    const manage = await send('button', 'group:spielesuche:manage:' + post.id);
    assert.match(textOf(manage), /Portal verwalten/);
    const close = buttonsOf(manage).find(b => b.label === 'Runde beenden');
    const question = await send('button', close.custom_id);
    assert.match(textOf(question), /für alle beenden/);
    await send('button', buttonsOf(question).find(b => b.label === 'Abbrechen').custom_id);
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
            edit: async (id, p) => calls.push(containerOf(p).accent_color),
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
    const payload = views.panel({ id: 'panel', plugin: 'spielesuche', panel: ['Valorant', 'Among Us', 'Minecraft'], board: '111111111111111111',
        privateRooms: true, activeCount: 2, plannedCount: 1, role: 'role' });
    assertV2(payload);
    assert.match(textOf(payload), /## Spielersuche/);
    assert.match(textOf(payload), /<#111111111111111111>/);
    assert.match(textOf(payload), /\*\*2\*\* aktiv · \*\*1\*\* geplant/);
    const menus = walk(payload.components).filter(c => c.type === 3);
    assert.equal(menus.length, 2);
    assert.match(menus[1].placeholder, /N.*Z/);
    assert.equal(menus[1].options[0].value, '0');
    assert.deepEqual(buttonsOf(payload).map(b => b.label), ['Eigenes Spiel', 'Gamertags', 'Rolle erhalten', 'Rolle abgeben']);
    assert.doesNotMatch(JSON.stringify(payload), /premium/i);
});

test('closing a game keeps the original message as a grey summary without actions', async () => {
    const calls = [];
    const board = {
        send: async body => { calls.push(body); return { id: 'post' }; },
        messages: { edit: async (id, body) => calls.push(body), pin: async () => {}, unpin: async () => calls.push('unpin') }
    };
    const game = { id: 'demo', plugin: 'spielesuche', channel: 'board', game: 'Portal', size: 2, count: 1, platform: 'PC',
        subtitle: 'Koop · PC', facts: [], comment: 'Bitte mit Mikro', vacancy: '1 Platz frei',
        host: userId, members: [userId], shop: 'https://store.steampowered.com/', spotlight: true,
        start: new Date().toISOString(), end: new Date(Date.now() + 60000).toISOString() };
    let saved = {};
    const run = group => groups.reconcile({ channels: { fetch: async () => board } }, 'demo', structuredClone(saved), group, value => { saved = structuredClone(value); });
    await run(game);
    const live = calls[0];
    assertV2(live);
    assert.match(textOf(live), /### Portal/);
    assert.match(textOf(live), /Koop · PC/);
    assert.match(textOf(live), new RegExp('<@' + userId + '>'));
    assert.match(textOf(live), /\[Zum Shop\]/);
    assert.deepEqual(saved.summary, { game: 'Portal', subtitle: 'Koop · PC', size: 2, count: 1, start: game.start });
    await run(null);
    const closed = calls[1];
    assert.equal(calls.at(-1), 'unpin');
    assertV2(closed);
    assert.equal(containerOf(closed).accent_color, 0x979c9f);
    assert.match(textOf(closed), /Portal · beendet/);
    assert.match(textOf(closed), /Koop · PC/);
    assert.match(textOf(closed), /Vorzeitig beendet · 1 Spieler/);
    assert.doesNotMatch(textOf(closed), /Platz frei/);
    assert.equal(buttonsOf(closed).length, 0);
    assert.deepEqual(closed.allowedMentions.parse, []);
});

test('a record without a summary closes with a generic line', () => {
    const payload = views.endedPost({ roundEnd: new Date(Date.now() - 1000).toISOString() });
    assertV2(payload);
    assert.match(textOf(payload), /Spielersuche beendet/);
    assert.match(textOf(payload), /Abgelaufen/);
});

test('the role mention is sent once and kept on edits without a second ping', async t => {
    t.mock.method(require('../bot/pluginRoles'), 'listPluginRoles', async () => [{ id: '333333333333333333' }]);
    const calls = [];
    const board = { send: async body => { calls.push(['send', body]); return { id: 'post' }; },
        messages: { edit: async (id, body) => calls.push(['edit', body]), pin: async () => {}, unpin: async () => {} } };
    const game = { id: 'ping', plugin: 'spielesuche', channel: 'board', game: 'Portal', size: 3, count: 1, host: userId,
        members: [userId], pingRole: '333333333333333333', start: new Date().toISOString(), end: new Date(Date.now() + 60000).toISOString() };
    let saved = {};
    const run = group => groups.reconcile({ channels: { fetch: async () => board } }, 'ping', structuredClone(saved), group, value => { saved = structuredClone(value); });
    await run(game);
    await run({ ...game, members: [userId, '444444444444444444'], count: 2 });
    const [[, first], [kind, edit]] = calls;
    assert.equal(first.components[0].content, '<@&333333333333333333>');
    assert.deepEqual(first.allowedMentions, { parse: [], roles: ['333333333333333333'] });
    assert.equal(kind, 'edit');
    assert.equal(edit.components[0].content, '<@&333333333333333333>');
    assert.deepEqual(edit.allowedMentions, { parse: [] });
});

test('an old embed post that Discord refuses to edit is replaced and pinned again', async () => {
    const calls = [];
    const board = { send: async () => { calls.push('send'); return { id: 'new' }; },
        messages: {
            edit: async () => { throw Object.assign(new Error('Invalid Form Body'), { code: 50035 }); },
            delete: async id => calls.push('delete ' + id), pin: async id => calls.push('pin ' + id), unpin: async () => {}
        } };
    const game = { id: 'old', plugin: 'spielesuche', channel: 'board', game: 'Portal', size: 2, count: 1, host: userId, members: [userId],
        spotlight: true, start: new Date().toISOString(), end: new Date(Date.now() + 60000).toISOString() };
    let saved = { message: 'legacy', channel: 'board', signature: '{"embeds":[]}', pinned: true };
    await groups.reconcile({ channels: { fetch: async () => board } }, 'old', saved, game, value => { saved = structuredClone(value); });
    assert.deepEqual(calls, ['delete legacy', 'send', 'pin new']);
    assert.equal(saved.message, 'new');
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

test('large catalogs and full teams respect Discord component and text limits', () => {
    const panel = Array.from({ length: 100 }, (_, i) => (i === 0 ? 'Z' : 'A') + i);
    const interface_ = views.panel({ panel, plugin: 'spielesuche', role: 'role' });
    assertV2(interface_);
    const menus = walk(interface_.components).filter(c => c.type === 3);
    assert.equal(menus.length, 4);
    assert.ok(menus.every(m => m.options.length <= 25));
    assert.equal(new Set(menus.flatMap(m => m.options.map(o => o.value))).size, 100);
    const members = Array.from({ length: 50 }, (_, i) => '123456789012345678' + String(i).padStart(2, '0'));
    const tags = Object.fromEntries(members.map(id => [id, 'Steam: ' + 'x'.repeat(200)]));
    const round = views.post({ id: 'big', plugin: 'spielesuche', game: 'Test', host: members[0], members, size: 50, count: 50,
        scheduled: true, start: new Date(Date.now() + 3600000).toISOString(), end: new Date(Date.now() + 7200000).toISOString(),
        subtitle: 'Koop', facts: [{ name: 'Erfahrung', value: 'Profi' }, { name: 'Ziel', value: 'Sieg' }], comment: 'y'.repeat(200),
        tags, report: true, vacancy: 'Voll', hostAvatar: 'https://cdn.discordapp.com/avatars/1/a.png' });
    assertV2(round);
    assert.equal(buttonsOf(round)[0].disabled, true);
    assert.ok(members.every(id => textOf(round).includes('<@' + id + '>')));
    assert.match(textOf(round), /\*\*Ziel\*\* Sieg/);
    assert.equal(walk(round.components).find(c => c.type === 11).media.url, 'https://cdn.discordapp.com/avatars/1/a.png');
    for (const payload of [views.controls({ plugin: 'spielesuche', id: 'big', game: 'Test', host: members[0], members, size: 50, count: 50,
        end: new Date().toISOString(), ai: true }, { id: 'voice', members: new Map(members.map(id => [id, { displayName: 'n'.repeat(32) }])) }),
    views.reminder({ plugin: 'spielesuche', id: 'big', end: new Date().toISOString() }),
    views.chatClosed(new Date().toISOString()),
    views.reply({ text: 'Wähle', join: members.map(id => ({ id, label: id })), id: 'x' }, 'spielesuche'),
    views.reply('Kurz.', 'spielesuche')]) assertV2(payload);
});

test('expanded and malformed shop links never break the roster or a round preview', () => {
    const members = Array.from({ length: 50 }, (_, i) => String(1200000000000000000n + BigInt(i)));
    const round = require('../plugins/spielesuche/game').validate({
        game: 'Portal', size: 50, shop: 'https://store.steampowered.com/' + '界'.repeat(368)
    }, assert.ok);
    assert.ok(round.shop.length > 3300, 'URL serialization expands multi-byte characters');
    const group = {
        ...round, id: 'big', plugin: 'spielesuche', host: members[0], members,
        vacancy: 'Voll', comment: '*'.repeat(200), subtitle: '_'.repeat(50),
        facts: [{ name: 'Ziel', value: 'x'.repeat(120) }]
    };
    for (const shop of [round.shop, 'bad legacy URL', 'https://store.steampowered.com/app/400/']) {
        const post = views.post({ ...group, shop });
        const preview = views.preview({ id: group.id, round: { ...group, shop }, seats: 50,
            starts: [{ label: 'Sofort', value: 'now' }], durations: [{ label: '3 Stunden', value: '3h' }] }, group.plugin);
        assert.ok(members.every(id => textOf(post).includes('<@' + id + '>')));
        for (const payload of [post, preview]) {
            assertV2(payload);
            assert.match(textOf(payload), /Hinweis/);
            assert.equal(textOf(payload).includes('[Zum Shop]'), shop.endsWith('/400/'));
        }
    }
});

test('reset clears the required channel settings and turns the plugin off', async () => {
    await host.setEnabled('spielesuche', true);
    await host.resetGroupSettings('spielesuche');
    assert.equal(host.isEnabled('spielesuche'), false);
    await assert.rejects(host.setEnabled('spielesuche', true), /Pflichtfeld/);
    await require('../plugin-sdk/state').writeSettings('spielesuche', { board: userId, panel: userId });
    await assert.rejects(host.setEnabled('spielesuche', true), /verschiedene Kanäle/);
});

test('public posts offer join, leave, manage and report while room controls stay non-destructive', () => {
    const game = { id: 'id', game: 'Portal', plugin: 'spielesuche', host: userId, members: [userId], size: 2, count: 1,
        report: true, start: new Date().toISOString(), end: new Date(Date.now()+60000).toISOString() };
    const board = views.post(game);
    assert.deepEqual(buttonsOf(board).map(b => b.label), ['Ich bin dabei', 'Verlassen', 'Verwalten', 'Melden']);
    assert.match(buttonsOf(board)[2].custom_id, /^group:spielesuche:manage:id/);
    assert.equal(textOf(board).split('Portal').length, 2);
    const planned = views.post({ ...game, scheduled: true, start: new Date(Date.now() + 3600000).toISOString() });
    assert.deepEqual(buttonsOf(planned).slice(0, 2).map(b => b.label), ['Voranmelden', 'Abmelden']);
    assert.match(textOf(planned), /Geplant/);
    const room = views.controls(game, null);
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
    assert.equal(messages.filter(m => /10 Minuten/.test(textOf(m))).length, 1);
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
    assert.match(textOf(posted), /### Portal/);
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
    assert.match(textOf(interaction.calls.at(-1)[1]), /<#123456789012345678>/);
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

test('menus update in place, the post opens new private replies and modals come before deferring', async () => {
    const { handle } = require('../bot/groupInteractions');
    const inputs = [];
    let answer = { id: 'draft', preview: true, round: { game: 'Portal', size: 4, vacancy: '3 Plätze frei', subtitle: 'PC',
        start: new Date().toISOString(), length: '3 Std.' }, options: [], seats: 4, start: 'now',
        starts: [{ value: 'now', label: 'Sofort' }], duration: '3h', durations: [{ value: '3h', label: '3 Std.' }] };
    const provider = { id: 'spielesuche', commands: [], provide: async input => { inputs.push(input); return answer; } };
    const ephemeral = { flags: { has: flag => flag === MessageFlags.Ephemeral } };
    const click = (kind, customId, message, extra = {}) => {
        const i = createFakeInteraction({ kind, customId, userId, roles: [], ...extra });
        i.guildId = process.env.DISCORD_GUILD_ID;
        i.message = message;
        return i;
    };
    const run = i => handle(i, () => [provider], async () => {}, async () => null, async () => 'https://discord.com/channels/1/2/3');
    const select = click('select', 'group:spielesuche:startAt:draft', ephemeral, { values: ['+15m'] });
    await run(select);
    assert.equal(select.calls[0][0], 'deferUpdate');
    assert.equal(inputs.at(-1).value, '+15m');
    assertV2(select.calls.at(-1)[1]);
    assert.ok(buttonsOf(select.calls.at(-1)[1]).some(b => b.label === 'Veröffentlichen'));
    const fromPost = click('button', 'group:spielesuche:manage:game', { flags: { has: () => false } });
    answer = { id: 'game', title: 'Portal verwalten', text: 'Läuft', rows: [[['close', 'Runde beenden', 4]]] };
    await run(fromPost);
    assert.equal(fromPost.calls[0][0], 'deferReply');
    assert.equal(fromPost.calls[0][1].flags, MessageFlags.Ephemeral);
    assert.match(textOf(fromPost.calls.at(-1)[1]), /Portal verwalten/);
    answer = { published: 'game', scheduled: false };
    const confirm = click('button', 'group:spielesuche:confirm:draft', ephemeral);
    await run(confirm);
    const published = confirm.calls.at(-1)[1];
    assert.deepEqual(buttonsOf(published).map(b => b.label), ['Zum Post', 'Verwalten']);
    assert.equal(buttonsOf(published)[0].url, 'https://discord.com/channels/1/2/3');
    const count = inputs.length;
    answer = { platform: 'PC', note: 'Mikro', shop: '', start: '' };
    for (const [customId, title, message] of [['group:spielesuche:details:draft', /Details/, ephemeral],
        ['group:spielesuche:customGame:', /Eigenes Spiel/, { flags: { has: () => false } }],
        ['group:spielesuche:report:game', /melden/, { flags: { has: () => false } }]]) {
        const i = click('button', customId, message);
        await run(i);
        assert.equal(i.calls[0][0], 'showModal');
        assert.match(i.calls[0][1].title, title);
    }
    const details = click('button', 'group:spielesuche:details:draft', ephemeral);
    await run(details);
    assert.equal(details.calls[0][1].components[0].components[0].value, 'PC');
    assert.equal(inputs.length, count + 2);
    const modal = click('modal', 'group:spielesuche:detailsSave:draft', ephemeral);
    modal.fields.getTextInputValue = key => ({ platform: 'Xbox', note: '', shop: '', start: '+1h' })[key];
    answer = { id: 'draft', title: 'x', text: 'y' };
    await run(modal);
    assert.equal(modal.calls[0][0], 'deferUpdate');
    assert.deepEqual(inputs.at(-1).fields, { platform: 'Xbox', note: '', shop: '', start: '+1h' });
});

test('the jump link after publishing points at the stored post', async () => {
    const { db, doc, setDoc, deleteDoc } = require('../firebaseAdmin');
    const ref = doc(db, 'discordGroups', 'spielesuche_linked');
    await setDoc(ref, { message: '555555555555555555', channel: '666666666666666666' });
    try {
        assert.equal(await groups.postedLink('spielesuche', 'linked'),
            'https://discord.com/channels/' + process.env.DISCORD_GUILD_ID + '/666666666666666666/555555555555555555');
        assert.equal(await groups.postedLink('spielesuche', 'unknown'), null);
    } finally {
        await deleteDoc(ref);
    }
});

test('group DMs are Components V2: invite, warning and a rating for up to 25 players', () => {
    const { groupMessage } = require('../plugin-sdk/discord');
    const players = Array.from({ length: 30 }, (_, i) => ({ userId: String(100000000000000000n + BigInt(i)), name: 'Spieler ' + i }));
    const rating = groupMessage('spielesuche', '### Runde beendet: Portal', null, { kind: 'rating', id: 'game', players });
    assertV2(rating);
    const selects = walk(rating.components).filter(c => c.type === 3);
    assert.deepEqual(selects.map(s => [s.custom_id, s.placeholder, s.min_values, s.max_values, s.options.length]), [
        ['group:spielesuche:rateUp:game', 'Positiv bewerten …', 1, 25, 25],
        ['group:spielesuche:rateDown:game', 'Negativ bewerten …', 1, 25, 25]
    ]);
    assert.equal(selects[0].options[0].label, 'Spieler 0');
    assert.match(textOf(rating), /Runde beendet: Portal/);
    const finished = groupMessage('spielesuche', 'Danke', null, { kind: 'rating', id: 'game', players: [] });
    assert.equal(walk(finished.components).some(c => c.type === 3), false);
    const invite = groupMessage('spielesuche', 'Alice sucht Mitspieler', { label: 'Zur Seite', url: 'https://dems.test/x' }, { kind: 'invite', id: 'k' });
    assertV2(invite);
    assert.deepEqual(buttonsOf(invite).map(b => b.label), ['Dabei', 'Zur Seite']);
    const alert = groupMessage('spielesuche', 'Rufwarnung', null, { kind: 'alert', id: '123456789012345678' });
    assert.deepEqual(buttonsOf(alert).map(b => b.custom_id), ['group:spielesuche:modBan:123456789012345678', 'group:spielesuche:ignore:123456789012345678']);
    assert.deepEqual(groupMessage('spielesuche', 'Nur Text', null, null), { content: 'Nur Text', components: [], allowedMentions: { parse: [] } });
});

test('rating menus ignore duplicate or missing player ids and never send blank option labels', () => {
    const { groupMessage } = require('../plugin-sdk/discord');
    const userId = '123456789012345678';
    const message = players => groupMessage('spielesuche', 'Feedback', null, { kind: 'rating', id: 'game', players });
    const rating = message([null, {}, { userId, name: '  ' }, { userId, name: 'Erneut' }]);
    const menus = walk(rating.components).filter(c => c.type === 3);
    assert.equal(menus.length, 2);
    for (const menu of menus) {
        assert.deepEqual(menu.options, [{ label: 'Mitglied', value: userId }]);
        assert.equal(menu.max_values, 1);
    }
    assert.equal(walk(message({}).components).some(c => c.type === 3), false);
});

test('a rating in a DM updates that message and passes every chosen player', async t => {
    const { handle } = require('../bot/groupInteractions');
    const guildId = process.env.DISCORD_GUILD_ID;
    const original = client.guilds.cache.get(guildId);
    t.after(() => original ? client.guilds.cache.set(guildId, original) : client.guilds.cache.delete(guildId));
    client.guilds.cache.set(guildId, { members: { fetch: async id => ({ roles: { cache: new Map() }, displayName: id }) } });
    const inputs = [];
    const provider = { id: 'spielesuche', commands: [], provide: async input => {
        inputs.push(input);
        return { rating: { id: 'game', players: [{ userId: '200000000000000000', name: 'Carol' }] }, text: '### Runde beendet: Portal\n2 positiv bewertet.' };
    } };
    const i = createFakeInteraction({ kind: 'select', customId: 'group:spielesuche:rateUp:game', userId, values: ['300000000000000000', '400000000000000000'] });
    i.guildId = null;
    i.message = { flags: { has: () => false } };
    assert.equal(await handle(i, () => [provider], async () => {}, async () => null), true);
    assert.equal(i.calls[0][0], 'deferUpdate');
    assert.deepEqual(inputs[0].values, ['300000000000000000', '400000000000000000']);
    assert.equal(inputs[0].action, 'rateUp');
    const payload = i.calls.at(-1)[1];
    assertV2(payload);
    assert.match(textOf(payload), /2 positiv bewertet/);
    assert.deepEqual(walk(payload.components).filter(c => c.type === 3).map(s => s.options.map(o => o.value)),
        [['200000000000000000'], ['200000000000000000']]);
    const other = createFakeInteraction({ kind: 'button', customId: 'group:spielesuche:manage:game', userId });
    other.guildId = null;
    assert.equal(await handle(other, () => [provider], async () => {}, async () => null), false);
});
