const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { MessageFlags } = require('discord.js');
const { createTempDir, createFakeInteraction } = require('./helpers');
const tmp = createTempDir('discord-hidden');
process.chdir(tmp);
delete process.env.NODE_ENV;
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(tmp, 'events.sqlite');
process.env.TIMEZONE = 'Europe/Berlin';

const bot = require('../bot');
const { db, doc, setDoc, getDoc, deleteDoc, updateDoc } = require('../firebaseAdmin');
const { handleChatCommand, handleAutocomplete } = require('../bot/commands');
const { handleMyLeaveButton, handleMySwitchButton } = require('../bot/myEvents');
const { handleEventRegisterButton, handleEventRegisterModal, handleEventSlotButton, handleEventSlotModal,
    handleSlotLeaveButton } = require('../bot/registration');
const { handleTentativeButton, handleTentativeModal } = require('../bot/tentative');
const { runDigests, publishReport, reportPreview } = require('../utils/discordDigests');
const flags = [{ hidden: true }, { isPrivate: true }, { private: true }, { visibility: 'private' }];
const base = {
    status: 'active', sitePreview: { enabled: true }, accessMode: 'open', allowTentative: true,
    slots: [{ id: 'one', name: 'Front', capacity: 4 }, { id: 'two', name: 'Back', capacity: 4 }]
};
const hidden = flags.map((flag, index) => ({ ...base, ...flag, title: 'Secret ' + index, id: 'secret-' + index }));
const visible = { ...base, id: 'visible', title: 'Offener Abend' };
const eventRef = id => doc(db, 'events', id);
const regRef = id => doc(db, 'registrations', 'reg-' + id);
const interaction = (commandName, kind = 'command', eventOption = 'secret-0') => {
    const request = createFakeInteraction({ commandName, kind, eventOption, userId: 'reader', roles: [] });
    request.options.getSubcommand = () => 'info';
    return request;
};

before(async () => {
    for (const [index, event] of [...hidden, visible].entries()) {
        await setDoc(eventRef(event.id), { ...event, startDate: new Date(Date.now() + (index + 1) * 86400000).toISOString() });
        await setDoc(regRef(event.id), { eventId: event.id, userId: 'reader', status: 'accepted', slotId: 'one' });
    }
});
after(() => bot.client.destroy());

test('a private flag supersedes preview consent on both digest pages and removes a previously visible date', async () => {
    const sent = [];
    const publish = async data => {
        sent.push(data);
        return { ok: true, messageId: data.messageId || String(sent.length) };
    };
    const options = { settings: { weekly: 'one', overview: 'two' }, now: new Date('2027-03-30T12:00:00Z'), publish };
    const events = [...hidden, visible].map(row => ({ ...row, startDate: '2027-03-31T12:00:00Z' }));
    await runDigests({ ...options, events: [{ ...events[0], hidden: false }, events.at(-1)] });
    assert.equal(sent.length, 2);
    await runDigests({ ...options, events });
    assert.equal(sent.length, 4);
    for (const page of sent.slice(2)) {
        assert.ok(page.messageId);
        assert.match(page.content, /Offener Abend/);
        assert.doesNotMatch(page.content, /secret/i);
    }
});

test('published reports of private events have no Discord preview and cannot be approved for a channel', async () => {
    const sent = [];
    for (const event of hidden) {
        const id = 'ended-' + event.id;
        await setDoc(eventRef(id), { ...event, status: 'archived', startDate: '2024-01-02T18:00:00Z' });
        await setDoc(doc(db, 'eventReports', id), { published: { summary: 'Secret' } });
        await assert.rejects(reportPreview(id), /frei zugänglichen Event/);
        await assert.rejects(publishReport({ id, channelId: '120000000000000002', approved: true,
            publish: async data => { sent.push(data); return { ok: true, messageId: 'x' }; } }), /frei zugänglichen Event/);
    }
    assert.equal(sent.length, 0);
});

for (const name of ['event', 'ask', 'register', 'unregister']) {
    test('/' + name + ' suggestions omit hidden events even for a registered participant', async () => {
        const request = interaction(name, 'autocomplete');
        await handleAutocomplete(request);
        assert.deepEqual(request.calls, [['respond', [{ name: visible.title, value: visible.id }]]]);
    });
}

for (const name of ['events', 'my-events']) {
    test('/' + name + ' skips private events before choosing the next date and handles an entirely private list', async t => {
        const request = interaction(name);
        await handleChatCommand(request);
        const text = JSON.stringify(request.calls);
        assert.match(text, /Offener Abend/);
        assert.doesNotMatch(text, /secret/i);
        if (name === 'my-events') assert.match(text, /Nächster Termin/);
        await updateDoc(eventRef(visible.id), { hidden: true });
        t.after(() => updateDoc(eventRef(visible.id), { hidden: false }));
        const empty = interaction(name);
        await handleChatCommand(empty);
        const reply = empty.calls.at(-1)[1];
        assert.ok(reply.flags & MessageFlags.Ephemeral);
        assert.match(reply.content, /kein/i);
        assert.doesNotMatch(reply.content, /secret|Offener Abend/i);
    });
}

for (const handler of [handleMyLeaveButton, handleMySwitchButton, handleEventRegisterButton, handleEventRegisterModal,
    handleEventSlotButton, handleEventSlotModal, handleTentativeButton, handleTentativeModal]) {
    test(handler.name + ' treats a stale event ID as missing before exposing event details', async () => {
        const request = interaction(null, handler.name.endsWith('Modal') ? 'modal' : 'button');
        await handler(request, 'secret-0', 'two');
        const reply = request.calls.at(-1)[1];
        assert.match(reply.content, /Event nicht gefunden/);
        assert.doesNotMatch(JSON.stringify(reply), /secret/i);
        assert.equal((await getDoc(regRef('secret-0'))).data().slotId, 'one');
    });
}

test('direct registration cannot use a hidden ID even when it used to be suggested', async () => {
    const request = interaction('register');
    await handleChatCommand(request);
    assert.match(request.calls.at(-1)[1].content, /Event nicht gefunden/);
});

test('direct unregistration does not repeat a newly hidden event title', async () => {
    const request = interaction('unregister', 'command', 'secret-3');
    await handleChatCommand(request);
    assert.equal((await getDoc(regRef('secret-3'))).exists(), false);
    assert.doesNotMatch(JSON.stringify(request.calls), /secret/i);
});

test('an old leave confirmation can still remove participation without repeating the hidden event title', async () => {
    const request = interaction(null, 'button');
    await handleSlotLeaveButton(request, 'secret-0');
    assert.doesNotMatch(JSON.stringify(request.calls), /secret/i);
    assert.equal((await getDoc(regRef('secret-0'))).exists(), false);
});

function fakeDiscord(t, client) {
    const { state } = require('../bot/client');
    const old = { client: state.client, isReady: state.isReady, dmsSent: state.dmsSent };
    t.after(() => Object.assign(state, old));
    state.client = client;
    state.isReady = true;
}

test('a hidden waitlist offer cannot send a DM through an old registration', async t => {
    const sent = [];
    fakeDiscord(t, { users: { fetch: async () => ({ send: payload => sent.push(payload) }) } });
    await setDoc(regRef('hidden-offer'), { eventId: 'secret-2', userId: 'reader', status: 'offered',
        offer: { expiresAt: new Date(Date.now() + 3600000).toISOString() } });
    const { sendWaitlistOffer } = require('../bot/waitlistOffers');
    assert.equal(await sendWaitlistOffer('reg-hidden-offer'), false);
    assert.deepEqual(sent, []);
    await deleteDoc(regRef('hidden-offer'));
});

test('a guest cannot join a newly private date through an old invitation or receive a new invitation', async t => {
    const sent = [];
    fakeDiscord(t, { users: { fetch: async () => ({ send: payload => sent.push(payload) }) } });
    const { sendGuestInvitation, handleGuestButton } = require('../bot/guests');
    const reg = 'guest-invitation';
    const ref = doc(db, 'registrations', reg);
    await setDoc(ref, { eventId: 'secret-1', userId: 'host', status: 'accepted', guests: [],
        pendingGuests: [{ userId: 'reader', status: 'pending' }] });
    const delivered = await sendGuestInvitation('reader', { id: 'host', displayName: 'Host' }, hidden[1], reg);
    const request = interaction(null, 'button');
    await handleGuestButton(request, 'guest_accept', reg, 'reader');
    assert.equal(delivered, false);
    assert.deepEqual(sent, []);
    assert.deepEqual((await getDoc(ref)).data().guests, []);
    assert.deepEqual((await getDoc(ref)).data().pendingGuests, []);
    assert.match(request.calls[0][1].content, /nicht mehr verfügbar/);
    assert.doesNotMatch(JSON.stringify(request.calls), /secret/i);
});

test('an old offer button clears the hidden title, details and link instead of echoing the original DM', async () => {
    const { handleOfferButton } = require('../bot/waitlistOffers');
    await setDoc(regRef('old-offer'), { eventId: 'secret-1', userId: 'reader', status: 'offered',
        offer: { expiresAt: new Date(Date.now() + 3600000).toISOString() } });
    const request = interaction(null, 'button');
    request.message = { content: 'Secret offer' };
    await handleOfferButton(request, true, 'reg-old-offer');
    const reply = request.calls.at(-1)[1];
    assert.doesNotMatch(JSON.stringify(reply), /secret/i);
    assert.deepEqual(reply.components, []);
    assert.equal((await getDoc(regRef('old-offer'))).data().status, 'offered');
});

test('a hidden running event sends no check-in invites and ignores the earlier check-in button', async t => {
    const { inviteToCheckin, handleCheckinButton } = require('../bot/checkin');
    const event = { ...base, title: 'Secret check-in', private: true, checkinEnabled: true, checkinCode: '123456',
        startDate: new Date(Date.now() - 60000).toISOString(), checkinMessage: 'Secret welcome' };
    await setDoc(eventRef('check'), event);
    await setDoc(regRef('check'), { userId: 'reader', eventId: 'check', status: 'accepted' });
    t.after(() => deleteDoc(eventRef('check')));
    const sent = [];
    await inviteToCheckin('check', event, { send: (...args) => sent.push(args) });
    const request = interaction(null, 'button');
    request.message = { content: 'Secret original' };
    await handleCheckinButton(request, 'check');
    assert.deepEqual(sent, []);
    assert.doesNotMatch(JSON.stringify(request.calls), /secret/i);
    assert.deepEqual((await getDoc(regRef('check'))).data(), { userId: 'reader', eventId: 'check', status: 'accepted' });
});

test('Discord presence uses the next visible title and count, ignoring hidden running and upcoming events', async t => {
    const { applyBotSettings, stopPresenceUpdates } = require('../bot/settings');
    const { rememberBotSettings, normalizeBotSettings } = require('../utils/botSettings');
    const values = [];
    fakeDiscord(t, { user: { setPresence: payload => values.push(payload) } });
    t.after(() => {
        stopPresenceUpdates();
        rememberBotSettings(normalizeBotSettings({}));
    });
    rememberBotSettings(normalizeBotSettings({ autoUpdatePresence: true, autoStatusCalendarEvents: true,
        activityText: '{events.count} {events.next} {events.list.details}' }));
    await updateDoc(eventRef('secret-2'), { startDate: new Date(Date.now() - 60000).toISOString() });
    await applyBotSettings();
    assert.equal(values[0].status, 'online');
    assert.match(values[0].activities[0].name, /^1 Offener Abend/);
    assert.doesNotMatch(JSON.stringify(values), /secret/i);
});

test('refreshing a previous announcement removes the hidden header, intro, roster and controls', async t => {
    const { refreshEventAnnouncements } = require('../bot/messages');
    const edits = [];
    const message = { content: 'Secret intro', edit: data => edits.push(data) };
    fakeDiscord(t, { channels: { fetch: async () => ({ messages: { fetch: async () => message } }) } });
    await updateDoc(eventRef('secret-2'), { announcements: [{ channelId: 'channel', messageId: 'announcement' }] });
    assert.equal(await refreshEventAnnouncements('secret-2'), true);
    assert.equal(edits.length, 1);
    assert.doesNotMatch(JSON.stringify(edits), /secret|event_register|event_ask|reader/i);
    assert.match(JSON.stringify(edits), /nicht mehr verfügbar/);
    assert.deepEqual(edits[0].allowedMentions, { parse: [] });
});
