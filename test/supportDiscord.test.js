const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { MessageFlags, ChannelType, PermissionsBitField, PermissionFlagsBits } = require('discord.js');
const { createTempDir } = require('./helpers');

const root = createTempDir('support-discord');
process.chdir(root);
delete process.env.NODE_ENV;
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(root, 'mock.sqlite');
require('../dev/mockMode');
const { GUILD, CHANNEL_ID, PERSONAS, ROLE_ID } = require('../dev/mockGuild');
const owner = PERSONAS.find(row => row.id === 'member').userId;
const team = PERSONAS.find(row => row.id === 'raider').userId;
const id = '1c6b7ef1-cdc3-466e-a750-58d93b9b29be';

test('only an explicitly private guild text channel for the current support role and bot can receive neutral notices', () => {
    const { isRestricted, notice } = require('../bot/support');
    const me = { id: 'bot' };
    const overwrite = (id, granted) => ({
        id, allow: new PermissionsBitField(granted ? [PermissionFlagsBits.ViewChannel] : []),
        deny: new PermissionsBitField(granted ? [] : [PermissionFlagsBits.ViewChannel])
    });
    const overwrites = new Map([[GUILD.id, overwrite(GUILD.id, false)], [ROLE_ID.RAID_TEAM, overwrite(ROLE_ID.RAID_TEAM, true)]]);
    const channel = {
        type: ChannelType.GuildText, guildId: GUILD.id, permissionOverwrites: { cache: overwrites },
        permissionsFor: () => new PermissionsBitField([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])
    };
    assert.ok(isRestricted(channel, GUILD.id, me, ROLE_ID.RAID_TEAM));
    assert.ok(!isRestricted(channel, GUILD.id, me, ROLE_ID.MEMBER));
    assert.ok(!isRestricted({ ...channel, guildId: 'other' }, GUILD.id, me, ROLE_ID.RAID_TEAM));
    overwrites.set(owner, overwrite(owner, true));
    assert.ok(!isRestricted(channel, GUILD.id, me, ROLE_ID.RAID_TEAM));
    overwrites.delete(owner);
    overwrites.delete(GUILD.id);
    assert.ok(!isRestricted(channel, GUILD.id, me, ROLE_ID.RAID_TEAM));
    const message = notice(id, 'f8ba37a6-31b7-46fe-9204-a2066df295d2');
    assert.deepEqual(message.allowedMentions, { parse: [] });
    assert.ok(message.enforceNonce);
    assert.match(JSON.stringify(message.components), new RegExp(id));
    assert.doesNotMatch(message.content, new RegExp(id));
});

test('missing rights and disabled plugins fail closed, real mock membership takes precedence over a stale browser', async () => {
    const { createSupportApi } = require('../plugin-sdk/support');
    let active = true;
    const settings = { teamRole: ROLE_ID.RAID_TEAM, teamChannel: CHANNEL_ID.GENERAL };
    const host = { active: () => active, limiter: { take: () => true }, setSupport() {} };
    const options = { id: 'support-tickets', official: true, host, readSettings: async () => settings,
        requirePermission() {}, requireOpen() {} };
    const api = createSupportApi(options);
    assert.equal((await api.access(owner)).team, false);
    assert.equal((await api.access(team)).team, true);
    assert.equal(await api.signal(id, id), null);
    settings.teamChannel = CHANNEL_ID.MOD_INTERNAL;
    assert.ok(await api.signal(id, id));
    settings.teamRole = ROLE_ID.MODERATOR;
    assert.equal((await api.access(team)).team, false);
    active = false;
    await assert.rejects(api.access(team));
    await assert.rejects(api.signal(id, id));
    assert.throws(() => createSupportApi({ ...options, official: false }).register(() => {}));
    assert.throws(() => createSupportApi({ ...options, requirePermission() { throw new Error('Berechtigung fehlt'); } }).register(() => {}));
});

test('a Discord modal has a private response, uses the interaction ID once and ignores bots and other guilds', async () => {
    const { handleSupport } = require('../bot/support');
    const calls = [], payloads = [];
    const submit = {
        id: '100000000000000122', user: { id: team }, guildId: GUILD.id, customId: 'support:submit:' + id,
        fields: { getTextInputValue: () => 'Eine private Antwort' },
        deferReply: async payload => payloads.push(payload),
        editReply: async payload => payloads.push(payload)
    };
    const provider = async input => {
        calls.push(input);
        return { id, status: 'working', category: 'technik', messages: [{ text: 'Eine private Antwort', staff: true }] };
    };
    assert.ok(await handleSupport(submit, provider));
    assert.equal(payloads[0].flags, MessageFlags.Ephemeral);
    assert.equal(calls[0].messageId, submit.id);
    assert.equal(calls[0].userId, team);
    assert.equal(calls[0].action, 'reply');
    assert.equal(calls[0].ticketId, id);
    assert.match(JSON.stringify(payloads[1]), /private Antwort/);
    await handleSupport({ ...submit, guildId: 'other' }, provider);
    await handleSupport({ ...submit, user: { id: team, bot: true } }, provider);
    assert.equal(calls.length, 1);
});

test('the private command tracks the real plugin lifecycle, reuses its history and rejects a provider retained after disable', async () => {
    const { initPlugins } = require('../plugin-sdk');
    const { commands } = require('../bot/support');
    const host = await initPlugins({ officialDir: path.join(__dirname, '../plugins'), customDir: path.join(root, 'optional') });
    const plugin = 'support-tickets';
    assert.deepEqual(commands(), []);
    await host.saveSettings(plugin, { teamRole: ROLE_ID.RAID_TEAM, teamChannel: CHANNEL_ID.MOD_INTERNAL });
    await host.setEnabled(plugin, true);
    assert.deepEqual(commands().map(command => command.name), ['support']);
    const provider = host.supportProvider();
    const create = { action: 'create', category: 'event', userId: owner, text: 'Nur privat', messageId: '981234567891234567' };
    const ticket = await provider(create);
    const reply = { action: 'reply', ticketId: ticket.id, userId: team, text: 'Antwort per Discord', messageId: '981234567891234568' };
    await provider(reply);
    await host.setEnabled(plugin, false);
    assert.deepEqual(commands(), []);
    assert.equal(host.supportProvider(), null);
    await assert.rejects(provider(reply), { status: 403 });
    await host.setEnabled(plugin, true);
    assert.equal((await host.supportProvider()(reply)).messages.length, 2);
    const reader = host.routesOf(plugin).find(route => route.method === 'GET' && route.path === '/tickets/:id');
    const view = await reader.handler({ user: { id: owner }, params: { id: ticket.id } });
    assert.equal(view.messages[1].text, reply.text);
    assert.equal(view.messages[1].origin, 'discord');
    await host.saveSettings(plugin, { teamRole: ROLE_ID.MODERATOR });
    await assert.rejects(host.supportProvider()({ action: 'view', userId: team, ticketId: ticket.id }), { status: 404 });
    await host.setEnabled(plugin, false);
});
