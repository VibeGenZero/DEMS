const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createTempDir, createFakeInteraction, dispatchInteraction } = require('./helpers');

// Without mock mode: the real Discord helpers of bot.js, never logged in.
// The mock-mode tests replace most of them by dev/mockBot.js, so this file
// pins what they do while the bot is not ready (B-01 split safety net).
const tmpDir = createTempDir('bot-real-exports');
process.chdir(tmpDir);
delete process.env.NODE_ENV;
delete process.env.DEV_MOCK;
for (const key of Object.keys(process.env)) {
    if (key === 'DATABASE_URL' || key.startsWith('PG') || key.startsWith('DISCORD_')) delete process.env[key];
}
process.env.SQLITE_PATH = path.join(tmpDir, 'real-exports.sqlite');

const bot = require('../bot');

after(async () => {
    bot.stopBot();
    await bot.client.destroy();
});

const STATUS_KEYS = [
    'online', 'username', 'avatarUrl', 'uptime', 'startedAt', 'ping', 'guildName', 'guildMemberCount',
    'guildId', 'dmsSent', 'commandsProcessed', 'reminderSchedulerActive', 'presenceAutoUpdate'
];

test('the real exports are in place without mock mode', () => {
    assert.equal(require('../dev/mockMode').IS_MOCK_MODE, false);
    assert.equal(bot.getBotStatus().username, null, 'not the mock status');
});

test('every Discord helper answers with its neutral value while the bot is not ready', async () => {
    const event = { id: 'ev', title: 'Abend', discordChannelId: 'c1', discordTextChannelId: 't1' };
    const neutral = {
        sendDM: [['u1', 'Hallo'], false],
        sendChannelMessage: [['c1', { components: [] }, { roleIds: ['r1'] }], false],
        sendPluginChannelMessage: [['c1', { content: 'Hallo', components: [] }], false],
        refreshEventAnnouncements: [['ev'], false],
        refreshPollMessages: [['poll'], false],
        markPollMessagesDeleted: [[{ id: 'poll', messages: [] }], false],
        assignRole: [['u1', 'r1', 'g1'], false],
        removeRole: [['u1', 'r1', 'g1'], false],
        removeRoleFromMembers: [['r1', ['u1', 'u2']], false],
        sendWaitlistOffer: [['reg1'], false],
        getUserRoles: [['u1', 'g1'], []],
        fetchMemberRoleIds: [['u1'], null],
        searchGuildMembers: [['ab'], []],
        fetchGuildMember: [['u1'], null],
        isGuildMember: [['u1', 'g1'], false],
        getGuildName: [['g1'], ''],
        getGuildIconUrl: [['g1'], null],
        getGuildRoles: [['g1'], []],
        getGuildChannels: [['g1'], []],
        getPublicGuildChannels: [['g1'], []],
        getGuildCategories: [['g1'], []],
        getGuildScheduledEvents: [['g1'], []],
        createScheduledEvent: [[event], null],
        createEventChannels: [[event], null],
        addParticipantToEventChannels: [[event, 'u1'], false],
        removeParticipantFromEventChannels: [[event, 'u1'], false],
        deleteEventChannels: [['ev'], false],
        sendGuestInvitation: [['g2', { id: 'u1', displayName: 'Host' }, event, 'reg1'], false],
        ensureAnnouncementThread: [[{ channelId: 'c1', messageId: 'm1' }, 'Abend', null], null],
        sendApprovalRequest: [['reg1'], null],
        closeApprovalRequest: [[{ id: 'reg1', eventId: 'ev', approvalMessage: { channelId: 'c1', messageId: 'm1' } }, { status: 'accepted', actorName: 'Mori' }], false],
        sendCheckinInvitations: [['ev'], 0],
        mirrorCommentToThread: [['c1'], null],
        deleteMirroredMessage: [[{ id: 'c1', discordMessageId: 'm1' }, { discordThread: { guildId: 'g1', threadId: 't1' } }], false],
        updateScheduledEvent: [[{ title: 'Abend', discordScheduledEventId: 's1' }], false],
        removeScheduledEvent: [[{ title: 'Abend', discordScheduledEventId: 's1' }], false],
        setScheduledEventStatus: [[{ title: 'Abend', discordScheduledEventId: 's1' }, 'active'], false],
        listPluginRoles: [[], []],
        setPluginRole: [['u1', 'r1', true], { ok: false, code: 'not_ready' }],
        closeEventThread: [[{ guildId: 'g1', threadId: 't1' }], false],
        reopenEventThread: [[{ guildId: 'g1', threadId: 't1' }], false]
    };
    for (const [name, [args, expected]] of Object.entries(neutral)) {
        assert.deepEqual(await bot[name](...args), expected, name);
    }
});

test('the bot status has the same keys and reflects scheduler, counters and stop', async () => {
    const before = bot.getBotStatus();
    assert.deepEqual(Object.keys(before), STATUS_KEYS);
    assert.equal(before.online, false);
    assert.equal(before.uptime, 0);
    assert.equal(before.startedAt, null);
    assert.equal(before.dmsSent, 0);
    assert.equal(before.reminderSchedulerActive, false);
    assert.equal(before.presenceAutoUpdate, false);

    bot.startReminderScheduler();
    assert.equal(bot.getBotStatus().reminderSchedulerActive, true);

    const interaction = createFakeInteraction({ kind: 'command', commandName: 'register', eventOption: 'missing', userId: 'u1' });
    await dispatchInteraction(bot.client, interaction);
    assert.equal(bot.getBotStatus().commandsProcessed, before.commandsProcessed + 1);

    bot.stopBot();
    assert.equal(bot.getBotStatus().reminderSchedulerActive, false);
});

test('without a token the bot does not start and settles with false', async () => {
    assert.equal(await bot.startBot(''), false);
    assert.equal(await bot.whenBotSettled(1000), false);
});

test('closing a request whose message was deleted in Discord answers false without throwing', async () => {
    const { state } = require('../bot/client');
    const originalFetch = bot.client.channels.fetch;
    const errors = [];
    const originalError = console.error;
    state.isReady = true;
    bot.client.channels.fetch = async () => { throw Object.assign(new Error('Unknown Message'), { code: 10008 }); };
    console.error = (...args) => errors.push(args.join(' '));
    try {
        const registration = { id: 'reg1', eventId: 'ev', userId: 'u1', approvalMessage: { channelId: 'c1', messageId: 'm1' } };
        assert.equal(await bot.closeApprovalRequest(registration, { status: 'accepted', actorName: 'Mori' }, { title: 'Abend' }), false);
        assert.deepEqual(errors, [], 'a gone message is not logged as an error');
    } finally {
        state.isReady = false;
        bot.client.channels.fetch = originalFetch;
        console.error = originalError;
    }
});

test('a plugin channel message is posted without any mentions, whatever the payload asks for', async () => {
    const { state } = require('../bot/client');
    const originalFetch = bot.client.channels.fetch;
    const sent = [];
    state.isReady = true;
    bot.client.channels.fetch = async (id) => ({ id, send: async (payload) => { sent.push(payload); return { id: 'm1' }; } });
    try {
        const payload = { content: '@everyone <@&123> hi', components: [], allowedMentions: { parse: ['everyone'] } };
        assert.equal(await bot.sendPluginChannelMessage('c1', payload), true);
        assert.deepEqual(sent, [{ content: '@everyone <@&123> hi', components: [], allowedMentions: { parse: [] } }]);
        const { MessageFlags } = require('discord.js');
        const components = [{ type: 17, components: [{ type: 10, content: '@everyone' }] }];
        assert.equal(await bot.sendPluginChannelMessage('c1', {
            ...payload, components, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        }), true);
        assert.deepEqual(sent[1], { flags: MessageFlags.IsComponentsV2, components, allowedMentions: { parse: [] } });
    } finally {
        state.isReady = false;
        bot.client.channels.fetch = originalFetch;
    }
});

test('a plugin channel message that Discord refuses answers false and is logged', async () => {
    const { state } = require('../bot/client');
    const originalFetch = bot.client.channels.fetch;
    const originalError = console.error;
    const errors = [];
    state.isReady = true;
    bot.client.channels.fetch = async () => { throw new Error('Missing Access'); };
    console.error = (...args) => errors.push(args.join(' '));
    try {
        assert.equal(await bot.sendPluginChannelMessage('c1', { content: 'Hallo', components: [] }), false);
        assert.equal(errors.length, 1);
    } finally {
        state.isReady = false;
        bot.client.channels.fetch = originalFetch;
        console.error = originalError;
    }
});

test('restartBot without a token answers invalid_token and stays offline (#138)', async () => {
    assert.deepEqual(await bot.restartBot(''), { ok: false, error: 'invalid_token' });
    assert.equal(bot.getBotStatus().online, false);
});

test('login errors are mapped to the codes the setup names (#138)', () => {
    const { classifyLoginError } = require('../bot/lifecycle');
    assert.equal(classifyLoginError(Object.assign(new Error('An invalid token was provided.'), { code: 'TokenInvalid' })), 'invalid_token');
    assert.equal(classifyLoginError(new Error('Used disallowed intents')), 'disallowed_intents');
    assert.equal(classifyLoginError(Object.assign(new Error('closed'), { code: 4014 })), 'disallowed_intents');
    assert.equal(classifyLoginError(Object.assign(new Error('closed'), { code: 4004 })), 'invalid_token');
    assert.equal(classifyLoginError(new Error('socket hang up')), 'unknown');
    assert.equal(classifyLoginError(null), 'unknown');
});

test('startBot requests the thread sync intents when the value arrives after loading the bot (#146)', async () => {
    const { GatewayIntentBits, Partials } = require('discord.js');
    const originalLogin = bot.client.login;
    let atLogin = null;
    // Like a value from the setup wizard: loadSystemConfig fills process.env after require('./bot')
    process.env.DISCORD_THREAD_SYNC = 'true';
    bot.client.login = async () => {
        atLogin = {
            messageContent: bot.client.options.intents.has(GatewayIntentBits.MessageContent),
            partials: [...bot.client.options.partials]
        };
        return 'token';
    };
    try {
        assert.equal(await bot.startBot('token'), true);
        assert.equal(atLogin.messageContent, true, 'Message Content intent requested at login');
        assert.ok(atLogin.partials.includes(Partials.Message) && atLogin.partials.includes(Partials.Channel));
        assert.ok(bot.client.options.intents.has(GatewayIntentBits.GuildMembers), 'base intents kept');
    } finally {
        bot.client.login = originalLogin;
        delete process.env.DISCORD_THREAD_SYNC;
    }
});

test('without the thread sync the bot asks for no Message Content intent (#146)', async () => {
    const { GatewayIntentBits } = require('discord.js');
    const originalLogin = bot.client.login;
    let messageContent = null;
    bot.client.login = async () => { messageContent = bot.client.options.intents.has(GatewayIntentBits.MessageContent); };
    try {
        await bot.startBot('token');
        assert.equal(messageContent, false);
        assert.deepEqual(bot.client.options.partials, []);
    } finally {
        bot.client.login = originalLogin;
    }
});

/** A fake guild for the plugin role helpers: roles by id, one member with role ids, the bot at position 10. */
function fakeGuild({ roles, memberRoles, calls, overwrites = {} }) {
    const asRole = (data) => ({ ...data, permissions: { toArray: () => [...data.permissions] } });
    // One channel whose overwrites allow the listed rights per role id
    const channel = { permissionOverwrites: { cache: new Map(Object.entries(overwrites).map(([id, allow]) => [id, { id, allow: { toArray: () => allow } }])) } };
    return {
        id: 'G',
        channels: { cache: new Map([['c1', channel]]) },
        members: {
            me: { roles: { highest: { position: 10 } } },
            fetch: async (userId) => {
                if (userId !== 'u1') throw new Error('Unknown Member');
                return {
                    user: { tag: 'kira' },
                    roles: {
                        cache: { has: (id) => memberRoles.includes(id) },
                        add: async (id) => { calls.push(['add', id]); },
                        remove: async (id) => { calls.push(['remove', id]); }
                    }
                };
            }
        },
        roles: {
            fetch: async (id) => {
                if (id === undefined) return new Map(roles.map(role => [role.id, asRole(role)]));
                const role = roles.find(entry => entry.id === id);
                if (!role) throw new Error('Unknown Role');
                return asRole(role);
            }
        }
    };
}

test('plugin roles: the guard runs on the live role, so a role that gained a right is refused', async () => {
    const { state } = require('../bot/client');
    const originalFetch = bot.client.guilds.fetch;
    const originalLog = console.log;
    const calls = [];
    const roles = [
        { id: 'vip', name: 'VIP', color: 0xa855f7, managed: false, position: 3, permissions: ['SendMessages'] },
        { id: 'mod', name: 'Mod', color: 0, managed: false, position: 4, permissions: ['ManageMessages'] },
        { id: 'top', name: 'Top', color: 0, managed: false, position: 11, permissions: [] },
        { id: 'G', name: '@everyone', color: 0, managed: false, position: 0, permissions: [] }
    ];
    state.isReady = true;
    process.env.DISCORD_GUILD_ID = 'G';
    bot.client.guilds.fetch = async () => fakeGuild({ roles, memberRoles: ['G'], calls });
    console.log = () => {};
    try {
        assert.deepEqual(await bot.listPluginRoles(), [{ id: 'vip', name: 'VIP', color: '#a855f7' }]);
        assert.deepEqual(await bot.setPluginRole('u1', 'vip', true), { ok: true, changed: true });
        assert.deepEqual(await bot.setPluginRole('u1', 'vip', false), { ok: true, changed: false });
        assert.deepEqual(await bot.setPluginRole('u2', 'vip', true), { ok: false, code: 'not_member' });
        for (const roleId of ['mod', 'top', 'G', 'gone']) {
            assert.deepEqual(await bot.setPluginRole('u1', roleId, true), { ok: false, code: 'forbidden' }, roleId);
        }
        // VIP is edited in Discord and now may delete messages
        roles[0].permissions.push('ManageMessages');
        assert.deepEqual(await bot.setPluginRole('u1', 'vip', true), { ok: false, code: 'forbidden' });
        assert.deepEqual(calls, [['add', 'vip']]);
    } finally {
        state.isReady = false;
        bot.client.guilds.fetch = originalFetch;
        console.log = originalLog;
    }
});

test('plugin roles: a role with a moderation right in a channel overwrite is refused', async () => {
    const { state } = require('../bot/client');
    const originalFetch = bot.client.guilds.fetch;
    const calls = [];
    const roles = [
        { id: 'vip', name: 'VIP', color: 0, managed: false, position: 3, permissions: ['SendMessages'] },
        { id: 'chanmod', name: 'Kanal-Mod', color: 0, managed: false, position: 2, permissions: ['SendMessages'] }
    ];
    state.isReady = true;
    process.env.DISCORD_GUILD_ID = 'G';
    bot.client.guilds.fetch = async () => fakeGuild({ roles, memberRoles: [], calls, overwrites: { chanmod: ['ViewChannel', 'ManageMessages'], vip: ['ViewChannel'] } });
    try {
        assert.deepEqual((await bot.listPluginRoles()).map(role => role.id), ['vip']);
        assert.deepEqual(await bot.setPluginRole('u1', 'chanmod', true), { ok: false, code: 'forbidden' });
        assert.deepEqual(calls, []);
    } finally {
        state.isReady = false;
        bot.client.guilds.fetch = originalFetch;
    }
});


test('group resources survive restart, follow membership and are removed after closure', async () => {
    assert.equal(await bot.syncGroups(), false);
    const { reconcile } = require('../bot/groups');
    const cache = new Map();
    const deleted = [];
    const board = {
        send: async payload => {
            assert.deepEqual(payload.allowedMentions.parse, []);
            return {id:'post'};
        },
        messages:{delete:async id => deleted.push(id)}
    };
    const guild = {
        id:'guild',members:{me:{id:'bot'}},
        channels:{
            cache,fetch:async id => id === 'board' ? board : cache.get(id),
            delete:async id => deleted.push(id),
            create:async options => {
                const room = {id:String(cache.size), permissions:options.permissionOverwrites,
                    permissionOverwrites:{set:async value => {room.permissions=value;}}};
                cache.set(room.id,room);
                return room;
            }
        }
    };
    let saved = {};
    const run = group => reconcile(guild,'key',structuredClone(saved),group,value => {saved=structuredClone(value);});
    const group = {members:['host','guest'],channel:'board',rooms:true,text:'Test',id:'id',plugin:'spielesuche'};
    await run(group);
    await run({...group,members:['host']});
    assert.equal(cache.size,2);
    for (const room of cache.values()) {
        assert.deepEqual(room.permissions.map(o=>o.id),['guild','bot','host']);
        assert.deepEqual(room.permissions[0].deny,['ViewChannel']);
    }
    await run(null);
    assert.deepEqual(deleted,['0','1','post']);
});
