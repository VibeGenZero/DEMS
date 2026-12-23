const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createTempDir } = require('./helpers');

// Mock mode with an own database; the empty cwd keeps a local .env out
const tmpDir = createTempDir('mock-bot');
process.chdir(tmpDir);
delete process.env.NODE_ENV;
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(tmpDir, 'bot.sqlite');

const bot = require('../bot');
const { GUILD, ROLE_ID, CHANNEL_ID, CATEGORY_ID, PERSONAS } = require('../dev/mockGuild');
const { db, doc, getDoc, setDoc } = require('../firebaseAdmin');

const raider = PERSONAS.find(persona => persona.id === 'raider');

after(async () => {
    await bot.client.destroy();
});

test('bot.js answers with the mock server when DEV_MOCK=true', async () => {
    assert.equal(await bot.getGuildName(GUILD.id), 'DEMS Dev Server');
    const roles = await bot.getGuildRoles(GUILD.id);
    assert.ok(roles.some(role => role.id === ROLE_ID.RAID_TEAM && role.name === 'Raid-Team'));
    assert.ok(roles.some(role => role.managed));
});

test('the mock server has no icon, so the login card shows its initials', async () => {
    assert.equal(await bot.getGuildIconUrl(GUILD.id), null);
});

test('only public channels are offered to members', async () => {
    const all = await bot.getGuildChannels(GUILD.id);
    const publicChannels = await bot.getPublicGuildChannels(GUILD.id);

    assert.ok(all.some(channel => channel.id === CHANNEL_ID.MOD_INTERNAL));
    assert.ok(!publicChannels.some(channel => channel.id === CHANNEL_ID.MOD_INTERNAL));
    assert.ok(all.every(channel => ['text', 'voice'].includes(channel.type)));

    const names = publicChannels.map(channel => channel.name);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
});

test('the mock server offers one category for event channels (#138)', async () => {
    assert.deepEqual(await bot.getGuildCategories(GUILD.id), [{ id: CATEGORY_ID.EVENTS, name: 'Events' }, { id: CATEGORY_ID.SPIELERSUCHE, name: 'Spielersuche' }]);
});

test('scheduled events for the import lie in the future', async () => {
    const events = await bot.getGuildScheduledEvents(GUILD.id);
    assert.equal(events.length, 2);
    assert.ok(events.every(event => event.name && event.scheduledStartTimestamp > Date.now()));
});

test('member roles come from the persona', async () => {
    const roles = await bot.getUserRoles(raider.userId, GUILD.id);
    assert.deepEqual(roles.map(role => role.id).sort(), [...raider.roles].sort());
    assert.ok(roles.every(role => /^#[0-9a-f]{6}$/.test(role.color)));
    assert.equal(await bot.isGuildMember(raider.userId, GUILD.id), true);
    assert.equal(await bot.isGuildMember('1', GUILD.id), false);
});

test('the periodic rights check reads the persona roles', async () => {
    // The personas are no Discord Administrators; admin rights come from the admin role
    assert.deepEqual(await bot.fetchMemberRoleIds(raider.userId), { isMember: true, roleIds: [...raider.roles], isAdministrator: false });
    assert.deepEqual(await bot.fetchMemberRoleIds('1'), { isMember: false, roleIds: [], isAdministrator: false });
});

test('messages are logged and reported as sent', async () => {
    const event = { title: 'Mock-Test', status: 'active', startDate: new Date().toISOString() };

    assert.equal(await bot.startBot(''), true);
    assert.equal(await bot.sendDM(raider.userId, 'Hallo Lena'), true);
    const intro = bot.buildAnnouncementIntro({ text: 'Neues Event!', roleIds: [ROLE_ID.RAID_TEAM] });
    const sent = await bot.sendChannelMessage(CHANNEL_ID.ANNOUNCEMENTS, bot.buildEventAnnouncement(event, 'evt-mock', undefined, intro), {
        roleIds: [ROLE_ID.RAID_TEAM]
    });
    assert.equal(sent.channelId, CHANNEL_ID.ANNOUNCEMENTS);
    assert.match(sent.messageId, /^\d+$/);
    assert.equal(sent.guildId, GUILD.id);
    assert.equal(await bot.sendGuestInvitation(raider.userId, { id: '1', displayName: 'Tom' }, { id: 'evt-mock', title: 'Mock-Test' }, 'reg-1'), true);
    assert.equal(await bot.assignRole(raider.userId, ROLE_ID.VIP, GUILD.id), true);
    assert.equal(await bot.removeRole(raider.userId, ROLE_ID.VIP, GUILD.id), true);
    assert.match(await bot.createScheduledEvent(event), /^\d{18}$/);

    const status = bot.getBotStatus();
    assert.equal(status.online, true);
    assert.equal(status.guildName, GUILD.name);
    assert.equal(status.dmsSent, 2);
});

test('event channels are simulated and stored on the event', async () => {
    const eventRef = doc(db, 'events', 'evt-channels');
    await setDoc(eventRef, { title: 'Channel-Test', channelConfig: { type: 'both' } });

    const created = await bot.createEventChannels({ id: 'evt-channels', title: 'Channel-Test', channelConfig: { type: 'both' } });
    assert.match(created.voiceId, /^\d{18}$/);
    assert.match(created.textId, /^\d{18}$/);
    assert.equal((await getDoc(eventRef)).data().discordTextChannelId, created.textId);

    const stored = { id: 'evt-channels', ...(await getDoc(eventRef)).data() };
    assert.equal(await bot.addParticipantToEventChannels(stored, raider.userId), true);
    assert.equal(await bot.removeParticipantFromEventChannels(stored, raider.userId), true);

    assert.equal(await bot.deleteEventChannels('evt-channels'), true);
    assert.equal((await getDoc(eventRef)).data().discordChannelId, null);
    assert.equal(await bot.deleteEventChannels('evt-channels'), false);
});

test('the "Zum Event" button of an announcement opens the event page', () => {
    const payload = bot.buildEventAnnouncement({ title: 'Link-Test', status: 'active' }, 'evt-link');
    const container = payload.components.map(component => component.toJSON()).find(component => component.type === 17);
    const row = container.components.find(component => component.type === 1);
    const linkButton = row.components.find(component => component.url);
    assert.equal(linkButton.label, 'Zum Event');
    assert.match(linkButton.url, /\/#event\/evt-link$/);
});

test('the mock opens a discussion thread once and keeps it (B-14)', async () => {
    const sent = { channelId: CHANNEL_ID.ANNOUNCEMENTS, messageId: '1', guildId: GUILD.id };
    const thread = await bot.ensureAnnouncementThread(sent, 'Thread-Test', null);
    assert.equal(thread.guildId, GUILD.id);
    assert.match(thread.threadId, /^\d{18}$/);
    assert.equal(await bot.ensureAnnouncementThread(sent, 'Thread-Test', thread), thread);
});

/** Collect everything printed with console.log while `fn` runs. */
async function captureLogs(fn) {
    const lines = [];
    const original = console.log;
    console.log = (...args) => lines.push(args.map(String).join(' '));
    try {
        await fn();
    } finally {
        console.log = original;
    }
    return lines.join('\n');
}

test('announcements are refreshed only when the event has stored messages', async () => {
    await setDoc(doc(db, 'events', 'evt-refresh'), { title: 'Live-Test', status: 'active', maxParticipants: 5 });
    assert.equal(await bot.refreshEventAnnouncements('evt-refresh'), false);

    await setDoc(doc(db, 'events', 'evt-refresh'), {
        title: 'Live-Test', status: 'active', maxParticipants: 5,
        announcements: [{ channelId: CHANNEL_ID.ANNOUNCEMENTS, messageId: '123' }]
    });
    let result;
    const output = await captureLogs(async () => { result = await bot.refreshEventAnnouncements('evt-refresh'); });
    assert.equal(result, true);
    assert.ok(output.includes('Ankündigung von "Live-Test" aktualisiert'));
    assert.equal(await bot.refreshEventAnnouncements('does-not-exist'), false);
});

test('private events use a neutral announcement in mock mode and cannot send guest, offer or check-in DMs', async () => {
    const event = { id: 'hidden-test', title: 'Secret event', status: 'active', visibility: 'private',
        startDate: new Date(Date.now() - 60000).toISOString(), checkinEnabled: true, checkinCode: '123456',
        announcements: [{ channelId: CHANNEL_ID.ANNOUNCEMENTS, messageId: '123', intro: 'Secret intro' }] };
    await setDoc(doc(db, 'events', event.id), event);
    await setDoc(doc(db, 'registrations', 'hidden-checkin'), { eventId: event.id, userId: 'reader', status: 'accepted' });
    await setDoc(doc(db, 'registrations', 'hidden-offer'), { eventId: event.id, userId: 'next', status: 'offered',
        offer: { expiresAt: new Date(Date.now() + 3600000).toISOString() } });
    const output = await captureLogs(async () => {
        assert.equal(await bot.refreshEventAnnouncements(event.id), true);
        assert.equal(await bot.sendGuestInvitation('reader', { displayName: 'Host' }, event, 'hidden-checkin'), false);
        assert.equal(await bot.sendCheckinInvitations(event.id), 0);
        assert.equal(await bot.sendWaitlistOffer('hidden-offer'), false);
    });
    assert.match(output, /nicht mehr verfügbar/);
    assert.doesNotMatch(output, /Secret|reader|event_register|next/);
});

test('deleted Discord messages count as gone', () => {
    assert.equal(bot.isGoneDiscordError({ code: 10008 }), true);
    assert.equal(bot.isGoneDiscordError({ code: 10003 }), true);
    assert.equal(bot.isGoneDiscordError({ code: 50013 }), false);
    assert.equal(bot.isGoneDiscordError(null), false);
});

test('the member search finds personas and members by the start or a part of their name (W-06)', async () => {
    const greta = await bot.searchGuildMembers('gre');
    assert.deepEqual(greta, [{ id: '200000000000000019', username: 'greta', displayName: 'Greta', avatar: '' }]);
    // The mock also matches inside the name; Discord itself only matches the start
    assert.ok((await bot.searchGuildMembers('ena')).some(member => member.id === raider.userId));
    assert.ok((await bot.searchGuildMembers('e')).length <= 10);
    assert.deepEqual(await bot.searchGuildMembers('zzz'), []);
});

test('a member lookup returns the member or false', async () => {
    assert.deepEqual(await bot.fetchGuildMember(raider.userId), { id: raider.userId, username: 'lena', displayName: 'Lena', avatar: '' });
    assert.equal(await bot.fetchGuildMember('1'), false);
});

test('the simulated bot logs in again at once (#138)', async () => {
    assert.deepEqual(await bot.restartBot('any-token'), { ok: true, guildName: GUILD.name });
});

test('switching the event assistant for Discord is logged instead of reaching Discord', async () => {
    let result;
    const output = await captureLogs(async () => { result = await bot.refreshAskFeature(); });
    assert.equal(result, true);
    assert.ok(output.includes('Befehle und Ankündigungen aktualisiert (Event-Assistent)'), output);
});

test('a plugin channel message is logged with its channel and text instead of reaching Discord', async () => {
    let result;
    const output = await captureLogs(async () => {
        result = await bot.sendPluginChannelMessage(CHANNEL_ID.ANNOUNCEMENTS, { content: 'Neue Einreichung', components: [] });
    });
    assert.equal(result, true);
    assert.ok(output.includes('Plugin-Nachricht in #ankündigungen'), output);
    assert.ok(output.includes('Neue Einreichung'), output);
});

test('plugin V2 channel messages show their nested text in the mock log', async () => {
    const output = await captureLogs(async () => bot.sendPluginChannelMessage(CHANNEL_ID.ANNOUNCEMENTS, {
        flags: 32768, components: [{ type: 17, components: [{ type: 10, content: 'Rufwarnung' }] }]
    }));
    assert.match(output, /Rufwarnung/);
});

test('plugins see only the roles the guard allows: not the bot, the admin or the moderator role', async () => {
    process.env.DISCORD_ADMIN_ROLE_ID = ROLE_ID.ADMIN;
    const roles = await bot.listPluginRoles();
    assert.deepEqual(roles.map(role => role.id), [ROLE_ID.RAID_TEAM, ROLE_ID.VIP, ROLE_ID.EVENT, ROLE_ID.MEMBER]);
    assert.deepEqual(roles.find(role => role.id === ROLE_ID.VIP), { id: ROLE_ID.VIP, name: 'VIP', color: '#a855f7' });
});

test('setPluginRole gives and takes a role once, logs only real changes and refuses forbidden roles', async () => {
    process.env.DISCORD_ADMIN_ROLE_ID = ROLE_ID.ADMIN;
    const kira = '200000000000000011';
    const lines = [];
    const original = console.log;
    console.log = (...args) => lines.push(args.map(String).join(' '));
    try {
        assert.deepEqual(await bot.setPluginRole(kira, ROLE_ID.VIP, true), { ok: true, changed: true });
        assert.deepEqual(await bot.setPluginRole(kira, ROLE_ID.VIP, true), { ok: true, changed: false });
        assert.deepEqual(await bot.setPluginRole(kira, ROLE_ID.VIP, false), { ok: true, changed: true });
        assert.deepEqual(await bot.setPluginRole(kira, ROLE_ID.VIP, false), { ok: true, changed: false });
        // Kira has Raid-Team in the mock server already
        assert.deepEqual(await bot.setPluginRole(kira, ROLE_ID.RAID_TEAM, true), { ok: true, changed: false });
        assert.deepEqual(await bot.setPluginRole(kira, ROLE_ID.MODERATOR, true), { ok: false, code: 'forbidden' });
        assert.deepEqual(await bot.setPluginRole(kira, ROLE_ID.ADMIN, false), { ok: false, code: 'forbidden' });
        assert.deepEqual(await bot.setPluginRole(kira, '119999999999999999', true), { ok: false, code: 'forbidden' });
        assert.deepEqual(await bot.setPluginRole('299999999999999999', ROLE_ID.VIP, true), { ok: false, code: 'not_member' });
    } finally {
        console.log = original;
    }
    const roleLines = lines.filter(line => line.includes('Rolle'));
    assert.equal(roleLines.length, 2);
    assert.ok(roleLines[0].includes('Rolle @VIP an Kira (200000000000000011) vergeben'), roleLines[0]);
    assert.ok(roleLines[1].includes('Rolle @VIP von Kira (200000000000000011) entfernt'), roleLines[1]);
});


test('load-test accounts are members of the mock server, so the role refresh keeps them logged in', async () => {
    const { LOAD_USER_MAX } = require('../dev/mockGuild');
    const userId = '300000000000000042';

    assert.deepEqual(await bot.fetchMemberRoleIds(userId), { isMember: true, roleIds: [ROLE_ID.MEMBER, ROLE_ID.RAID_TEAM], isAdministrator: false });
    assert.equal(await bot.isGuildMember(userId), true);
    assert.equal(await bot.isGuildMember(`3${String(LOAD_USER_MAX + 1).padStart(17, '0')}`), false);
    // Not offered in the member search: thousands of „Lasttest“ hits would bury the real names
    assert.equal((await bot.searchGuildMembers('Lasttest')).length, 0);
});
