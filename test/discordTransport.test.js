// Real discord.js serialization and HTTP, with a loopback receiver instead of a gateway login.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const { createTempDir } = require('./helpers');
const { officialPlugin } = require('./officialPluginHelper');
const { buildSiteUrl } = require('../utils/eventUrl');
const { Client, ClientUser, Guild, MessageFlags } = require('discord.js');

const tmp = createTempDir('discord-transport');
process.chdir(tmp);
for (const key of Object.keys(process.env)) {
    if (['DATABASE_URL', 'DEV_MOCK', 'NODE_ENV'].includes(key) || key.startsWith('PG') || key.startsWith('DISCORD_')) delete process.env[key];
}
process.env.SQLITE_PATH = path.join(tmp, 'transport.sqlite');
process.env.BASE_URL = 'https://dems.example.org';
const bot = require('../bot');
const { state } = require('../bot/client');
const { rememberBotSettings } = require('../utils/botSettings');
const { createMessageLimiter, createDiscordApi } = require('../plugin-sdk/discord');
const { db, doc, setDoc } = require('../firebaseAdmin');
const groups = require('../plugins/spielesuche/plugin.json');
const submissions = require('../plugins/event-submissions/plugin.json');

const guildId = '123456789012345671';
process.env.DISCORD_GUILD_ID = guildId;
const channelId = '123456789012345672';
const dmId = '123456789012345673';
const roleId = '123456789012345674';
const member = { id: '123456789012345675', username: 'Spieler', discriminator: '0', avatar: null };
const author = { ...member, id: '123456789012345676', username: 'DEMS', bot: true };
const link = { label: 'Zur Seite', url: process.env.BASE_URL + '/#events' };
const posts = [];
const commands = [];
const readBack = [];
let failure;
let restricted;

const receiver = createServer(async (req, res) => {
    function reply(status, data) {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(data));
    }
    let json = '';
    for await (const chunk of req) json += chunk;
    const body = json && JSON.parse(json);
    const path = req.url.split('?')[0];
    if (path === '/v10/users/@me') return reply(200, author);
    if (req.method === 'GET' && path.startsWith('/v10/channels/' + channelId + '/messages/')) {
        readBack.push(path);
        const post = posts.find(p => p.target === channelId);
        if (post) return reply(200, { ...post.body, channel_id: channelId, id: path.split('/').pop(), author });
    }
    if (path === '/v10/applications/' + author.id + '/guilds/' + guildId + '/commands' && req.method === 'PUT') {
        commands.push(body);
        return failure ? reply(failure.status, failure) : reply(200, body);
    }
    if (path === '/v10/users/' + member.id) return reply(200, member);
    if (path === '/v10/users/@me/channels' && body.recipient_id === member.id) {
        return reply(200, { id: dmId, type: 1, recipients: [member], last_message_id: null });
    }
    if (path === '/v10/guilds/' + guildId + '/members/' + author.id) return reply(200, { user: author, roles: [] });
    if (path === '/v10/guilds/' + guildId + '/roles/' + roleId) {
        return reply(200, { id: roleId, name: 'Team', permissions: '0', position: 1, managed: false });
    }
    if (path === '/v10/channels/' + channelId) {
        return reply(200, {
            id: channelId, guild_id: guildId, type: 0, name: 'test',
            permission_overwrites: restricted ? [
                { id: guildId, type: 0, allow: '0', deny: '1024' },
                { id: roleId, type: 0, allow: '1024', deny: '0' },
                { id: author.id, type: 1, allow: '3072', deny: '0' }
            ] : []
        });
    }
    const target = [channelId, dmId].find(id => path === '/v10/channels/' + id + '/messages');
    if (!target || req.method !== 'POST') return reply(404, { code: 10003, message: 'Unknown Channel' });
    posts.push({ target, body });
    if (failure) return reply(failure.status, failure);
    const mentions = body.allowed_mentions;
    const v2 = !!(body.flags & MessageFlags.IsComponentsV2);
    if ((!v2 && body.components?.some(c => c.type === 17)) || (v2 && body.content != null)
        || (mentions?.roles?.length && mentions.parse.includes('roles'))) {
        return reply(400, { code: 50035, message: 'Invalid Form Body' });
    }
    return reply(200, {
        id: '12345678901234568' + posts.length, channel_id: target, author, type: 0, timestamp: new Date().toISOString(),
        content: '', attachments: [], embeds: [], mentions: [], mention_roles: [], ...body
    });
});

const original = state.client;
before(async () => {
    receiver.listen(0, '127.0.0.1');
    await once(receiver, 'listening');
    const api = 'http://127.0.0.1:' + receiver.address().port;
    const client = new Client({ intents: [], rest: { api, timeout: 3000, retries: 0 } });
    client.rest.setToken('local-only');
    client.user = new ClientUser(client, author);
    client.guilds.cache.set(guildId, new Guild(client, {
        id: guildId, name: 'Test', roles: [{ id: guildId, name: '@everyone', permissions: '0', position: 0 }]
    }));
    state.client = client;
    await setDoc(doc(db, 'users', member.id), { displayName: member.username });
});
beforeEach(() => {
    state.isReady = true;
    state.dmsSent = 0;
    failure = null;
    restricted = false;
    posts.length = 0;
    commands.length = 0;
    readBack.length = 0;
    rememberBotSettings({ dmNotifications: true });
});
after(async () => {
    state.isReady = false;
    receiver.close();
    await state.client.destroy();
    state.client = original;
    await original.destroy();
});

function api(manifest, settings = { log: channelId, notifyChannel: channelId }) {
    return createDiscordApi({
        official: true, pluginId: manifest.id, permissions: manifest.permissions, settingsSchema: manifest.settings,
        readSettings: async () => settings, limiter: createMessageLimiter(), log: console
    });
}

test('the manual Discord check only sends to the configured test guild and reads its own post back', async () => {
    const { checkDiscord } = require('../scripts/check-discord');
    const config = { DISCORD_TEST_BOT_TOKEN: 'local-only', DISCORD_TEST_GUILD_ID: guildId, DISCORD_TEST_CHANNEL_ID: channelId };
    const client = new Client({ intents: [], rest: { api: 'http://127.0.0.1:' + receiver.address().port, retries: 0 } });
    try {
        for (const key of Object.keys(config)) {
            await assert.rejects(checkDiscord(client, { ...config, [key]: '' }), /DISCORD_TEST/);
        }
        await assert.rejects(checkDiscord(client, { ...config, DISCORD_TEST_GUILD_ID: roleId }), /Testserver/);
        assert.equal(posts.length, 0);
        assert.equal(readBack.length, 0);
        const url = await checkDiscord(client, config);
        assert.equal(posts.length, 1);
        assert.equal(posts[0].target, channelId);
        assert.deepEqual(posts[0].body.allowed_mentions, { parse: [] });
        assert.equal(posts[0].body.flags, MessageFlags.IsComponentsV2);
        assert.equal(posts[0].body.enforce_nonce, true);
        assert.match(posts[0].body.nonce, /^[a-f0-9]{24}$/);
        assert.deepEqual(readBack, ['/v10/channels/' + channelId + '/messages/' + url.split('/').pop()]);
        assert.equal(url, 'https://discord.com/channels/' + guildId + '/' + channelId + '/123456789012345681');
    } finally { await client.destroy(); }
});

test('a successful POST with different content on read-back fails the manual Discord check', async t => {
    const { checkDiscord } = require('../scripts/check-discord');
    const config = { DISCORD_TEST_BOT_TOKEN: 'local-only', DISCORD_TEST_GUILD_ID: guildId, DISCORD_TEST_CHANNEL_ID: channelId };
    const client = state.client;
    const get = client.rest.get.bind(client.rest);
    t.mock.method(client.rest, 'get', async (...args) => {
        const result = await get(...args);
        if (args[0].includes('/messages/')) result.components[0].components[0].content = 'Andere Nachricht';
        return result;
    });
    await assert.rejects(checkDiscord(client, config), /stimmt nicht/);
    assert.equal(posts.length, 1);
    assert.equal(readBack.length, 1);
});

test('even a client rejection without an error object returns false on every send path', async t => {
    const fail = async () => { throw null; };
    t.mock.method(state.client.channels, 'fetch', fail);
    t.mock.method(state.client.users, 'fetch', fail);
    assert.equal(await bot.sendPluginChannelMessage(channelId, { content: 'Test' }), false);
    assert.equal(await bot.sendChannelMessage(channelId, { components: [] }), false);
    assert.equal(await bot.sendDM(member.id, 'Test'), false);
    assert.equal(state.dmsSent, 0);
    assert.equal(posts.length, 0);
});

test('a community challenge posts exactly once after the qualifying check-in', async () => {
    const settings = { successChannel: channelId };
    const discord = api(require('../plugins/challenges/plugin.json'), settings);
    const challenge = officialPlugin(require('../plugins/challenges/server').register, {
        discord, siteUrl: buildSiteUrl, settings: { get: async () => settings }, calendar: require('../plugin-sdk/calendar'),
        events: { list: async () => [{ id: 'event', status: 'active' }] },
        registrations: { list: async () => [{
            id: 'registration', eventId: 'event', status: 'accepted', checkedIn: true, checkedInAt: new Date().toISOString()
        }] }
    });
    await challenge.data.set('goals', 'goal', {
        type: 'checkins', title: 'Gemeinsam', start: '2021-01-01', end: '2099-01-01', target: 1, active: true, notify: true
    });
    await Promise.all([challenge.emit('registration.checkedIn'), challenge.emit('registration.checkedIn')]);
    assert.ok((await challenge.data.get('goals', 'goal')).notifiedAt);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].target, channelId);
    assert.equal(posts[0].body.components[0].components[0].url, buildSiteUrl('p/challenges'));
    assert.deepEqual(posts[0].body.allowed_mentions, { parse: [] });
});

test('badge award delivers both the opted-in DM and a separate channel announcement', { timeout: 5000 }, async () => {
    const settings = { dmOnAward: true, announceChannel: channelId };
    const discord = api(require('../plugins/badges/plugin.json'), settings);
    const done = Promise.withResolvers();
    const app = officialPlugin(() => {});
    // The engine runs its effects in the background. Await the last Discord request.
    const engine = require('../plugins/badges/engine').createEngine({
        data: app.data, settings: { get: async () => settings }, siteUrl: buildSiteUrl,
        members: { get: async () => ({ name: member.username }) }, notifications: { send: async () => ({ immediate: true }) },
        log: { error: message => done.reject(new Error(message)) },
        discord: { ...discord, sendChannelMessage: (...args) => {
            const result = discord.sendChannelMessage(...args);
            done.resolve(result);
            return result;
        } }
    });
    await engine.serial(() => engine.award({
        badge: { id: 'first', name: 'Premiere' }, userId: member.id, by: 'team', notify: true
    }));
    assert.equal(await done.promise, true);
    assert.deepEqual(posts.map(p => p.target), [dmId, channelId]);
    for (const { body } of posts) {
        assert.match(body.content, /Premiere/);
        assert.deepEqual(body.allowed_mentions, { parse: [] });
    }
});

test('support checks current channel permissions and sends only a neutral private opener', async () => {
    const { createSupportApi } = require('../plugin-sdk/support');
    const support = createSupportApi({
        id: 'support-tickets', official: true, requirePermission() {}, requireOpen() {},
        host: { active: () => true, limiter: createMessageLimiter() },
        readSettings: async () => ({ teamChannel: channelId, teamRole: roleId })
    });
    const ticket = '1c6b7ef1-cdc3-466e-a750-58d93b9b29be';
    const message = 'f8ba37a6-31b7-46fe-9204-a2066df295d2';
    assert.equal(await support.signal(ticket, message), null);
    restricted = true;
    assert.ok(await support.signal(ticket, message));
    restricted = false;
    assert.equal(await support.signal(ticket, message), null, 'the channel has since become public');
    assert.equal(posts.length, 1);
    const [{ target, body }] = posts;
    assert.equal(target, channelId);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.equal(body.components[0].components[0].custom_id, 'support:view:' + ticket);
    assert.equal(body.enforce_nonce, true);
    assert.ok(!body.content.includes(ticket));
});

test('a submission notifies the team, then competing decisions produce one private reply', { timeout: 5000 }, async () => {
    const settings = { notifyChannel: channelId };
    const discord = api(submissions, settings);
    const notified = Promise.withResolvers();
    const answered = Promise.withResolvers();
    const app = officialPlugin(require('../plugins/event-submissions/server').register, {
        settings: { get: async () => settings }, siteUrl: buildSiteUrl,
        discord: {
            sendChannelMessage: (...args) => {
                notified.resolve(discord.sendChannelMessage(...args));
                return notified.promise;
            },
            sendDM: (...args) => {
                answered.resolve(discord.sendDM(...args));
                return answered.promise;
            }
        }
    });
    const { id } = await app.request('post', '/', { ...member, name: member.username }, { title: '@everyone Neue Einreichung' });
    assert.equal(await notified.promise, true);
    assert.equal(posts.length, 1);
    const [{ target, body }] = posts;
    assert.equal(target, channelId);
    assert.match(body.content, /Neue Einreichung/);
    assert.equal(body.components[0].components[0].url, buildSiteUrl('p/event-submissions'));
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    const reject = name => app.request('post', '/:id/reject', { id: name, isAdmin: true }, { reason: 'Terminkonflikt' }, { id });
    const result = await Promise.allSettled([reject('alex'), reject('lea')]);
    assert.deepEqual(result.map(r => r.reason?.status || r.value.status), ['rejected', 409]);
    assert.equal(await answered.promise, true);
    assert.deepEqual(posts.map(post => post.target), [channelId, dmId]);
    assert.match(posts[1].body.content, /Terminkonflikt/);
    assert.deepEqual(posts[1].body.allowed_mentions, { parse: [] });
});

test('feedback requests recheck privacy and send one DM with the current event link', { timeout: 5000 }, async () => {
    const event = { id: 'public', title: 'Freitag', status: 'archived', startDate: new Date(Date.now() - 3 * 3600000).toISOString() };
    const discord = api(require('../plugins/event-feedback/plugin.json'));
    const delivered = Promise.withResolvers();
    const app = officialPlugin(require('../plugins/event-feedback/server').register, {
        siteUrl: buildSiteUrl,
        events: { get: async id => ({ ...event, id, hidden: id === 'private' }) },
        registrations: { list: async () => [{ userId: member.id, status: 'accepted' }] },
        discord: { sendDM: (...args) => {
            const result = discord.sendDM(...args);
            delivered.resolve(result);
            return result;
        } }
    });
    await app.emit('event.ended', { event: { ...event, id: 'private' } });
    await app.emit('event.ended', { event });
    await app.emit('event.ended', { event });
    assert.equal(await delivered.promise, true);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].target, dmId);
    assert.match(posts[0].body.content, /Freitag/);
    assert.equal(posts[0].body.components[0].components[0].url, buildSiteUrl('p/event-feedback/public'));
    assert.deepEqual(posts[0].body.allowed_mentions, { parse: [] });
});

test('group moderation buttons reach the log channel as Components V2', async () => {
    const group = { kind: 'alert', id: member.id };
    const sent = await api(groups).sendChannelMessage('log', { text: 'Rufwarnung', group });
    assert.equal(posts.length, 1);
    const [{ target, body }] = posts;
    assert.equal(target, channelId);
    assert.equal(body.flags, MessageFlags.IsComponentsV2);
    assert.equal(body.content, undefined);
    assert.equal(body.components[0].type, 17);
    assert.deepEqual(body.components[0].components[1].components.map(c => c.custom_id),
        ['modBan', 'ignore'].map(action => 'group:spielesuche:' + action + ':' + member.id));
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.equal(sent, true);
});

test('DMs use the recipient channel, respect the global switch and count successful sends only', async () => {
    const discord = api(groups);
    const invitation = { text: 'Mitspielen?', link, group: { kind: 'invite', id: 'runde' } };
    rememberBotSettings({ dmNotifications: false });
    assert.equal(await discord.sendDM(member.id, invitation), false);
    assert.equal(posts.length, 0);
    rememberBotSettings({ dmNotifications: true });
    assert.equal(await discord.sendDM(member.id, invitation), true);
    const [{ target, body }] = posts;
    assert.equal(target, dmId);
    assert.equal(body.flags, MessageFlags.IsComponentsV2);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.equal(body.components[0].components[1].components[0].custom_id, 'group:spielesuche:join:runde');
    failure = { status: 403, code: 50007, message: 'Cannot send messages to this user' };
    assert.equal(await discord.sendDM(member.id, invitation), false);
    assert.equal(state.dmsSent, 1);
});

test('announcement role allowlists are never combined with automatic role parsing', async () => {
    const payload = bot.buildEventAnnouncement({ title: 'Runde' }, 'event', undefined, '<@&' + roleId + '> @everyone');
    for (const pingEveryone of [true, false]) {
        const result = await bot.sendChannelMessage(channelId, payload, { roleIds: [roleId], pingEveryone });
        assert.deepEqual(posts.at(-1).body.allowed_mentions, { parse: pingEveryone ? ['everyone'] : [], roles: [roleId] });
        assert.equal(result.channelId, channelId);
        assert.equal(result.guildId, guildId);
    }
});

test('offline, missing channel, denied and unavailable Discord do not produce a false success or break subsequent sends', async () => {
    const discord = api(submissions);
    const send = () => discord.sendChannelMessage('notifyChannel', { text: 'Vorschlag' });
    state.isReady = false;
    assert.equal(await send(), false);
    state.isReady = true;
    assert.equal(await bot.sendPluginChannelMessage('123456789012345699', { content: 'Test' }), false);
    assert.equal(posts.length, 0);
    failure = { status: 403, code: 50013, message: 'Missing Permissions' };
    assert.equal(await send(), false);
    failure = { status: 503, message: 'Service Unavailable' };
    assert.equal(await send(), false);
    failure = null;
    assert.equal(await send(), true);
    assert.equal(posts.length, 3);
});

test('an outstanding or just failed command registration is not repeated by the scheduler', async t => {
    t.mock.method(require('../plugin-sdk'), 'pluginHost', () => ({ groupProviders: () => [], supportProvider: () => null }));
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const response = Promise.withResolvers();
    const put = t.mock.method(state.client.rest, 'put', () => Promise.resolve());
    put.mock.mockImplementationOnce(() => response.promise);
    const pending = require('../bot/support').refreshSupportCommands();
    now += 65000;
    await bot.syncGroups();
    const inFlight = put.mock.callCount();
    response.reject(new Error('Timeout'));
    assert.equal(await pending, false);
    await bot.syncGroups();
    assert.equal(inFlight, 1);
    assert.equal(put.mock.callCount(), 1);
});

test('slash commands report failures, retry after a delay and reflect installed plugins without repeated PUTs', async t => {
    let active = true;
    const groups = { id: 'spielesuche', provide: async () => [], commands: require('../plugins/spielesuche/commands').commands };
    t.mock.method(require('../plugin-sdk'), 'pluginHost', () => ({
        groupProviders: () => active ? [groups] : [], supportProvider: () => active ? {} : null
    }));
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const support = require('../bot/support');
    failure = { status: 503, message: 'Service Unavailable' };
    assert.equal(await support.refreshSupportCommands(), false);
    assert.equal(commands.length, 1);
    const names = commands[0].map(c => c.name);
    for (const name of ['events', 'spielersuche', 'runde', 'support']) assert.ok(names.includes(name), name);
    assert.equal(new Set(names).size, names.length);
    failure = null;
    await bot.syncGroups();
    assert.equal(commands.length, 1, 'no rapid retries');
    now += 61000;
    await bot.syncGroups();
    await bot.syncGroups();
    assert.equal(commands.length, 2, 'retry once');
    active = false;
    await bot.syncGroups();
    assert.equal(commands.length, 3);
    assert.ok(commands[2].every(c => !['spielersuche', 'runde', 'support'].includes(c.name)));
    state.isReady = false;
    assert.equal(await support.refreshSupportCommands(), false);
    assert.equal(commands.length, 3);
});
