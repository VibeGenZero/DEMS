const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createTempDir } = require('./helpers');

// Mock mode with an own, empty database; the empty cwd keeps a local .env out
const tmpDir = createTempDir('reminder-scheduler');
process.chdir(tmpDir);
delete process.env.NODE_ENV;
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(tmpDir, 'reminders.sqlite');

const bot = require('../bot');
const { db, doc, getDoc, setDoc, deleteDoc } = require('../firebaseAdmin');

after(async () => {
    await bot.client.destroy();
});

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-10-20T16:00:00.000Z');
const inHours = (hours) => new Date(NOW.getTime() + hours * HOUR).toISOString();
const PARTICIPANT = '200000000000000003';

/**
 * Store one active event with one accepted participant.
 *
 * @param {string} id -> Event id.
 * @param {Object} fields -> Event fields (startDate, reminderHours, ...).
 * @returns {Promise<void>}
 */
async function storeEvent(id, fields) {
    await setDoc(doc(db, 'events', id), { title: `Event ${id}`, status: 'active', eventStartNotificationSent: false, ...fields });
    await setDoc(doc(db, 'registrations', `reg-${id}`), { eventId: id, userId: PARTICIPANT, status: 'accepted' });
}

const storedEvent = async (id) => (await getDoc(doc(db, 'events', id))).data();

/**
 * Run one scheduler pass with a recording DM function; only one event exists at a time.
 *
 * @param {Function} [onSend] -> Called for every DM before it is recorded.
 * @returns {Promise<Array<{ userId: string, message: string }>>} -> DMs sent in this pass.
 */
async function runPass(onSend = async () => {}) {
    const sent = [];
    await bot.checkReminders({ now: NOW, send: async (userId, message) => { await onSend(userId, message); sent.push({ userId, message }); } });
    return sent;
}

async function removeEvent(id) {
    await deleteDoc(doc(db, 'events', id));
    await deleteDoc(doc(db, 'registrations', `reg-${id}`));
}

test('private active dates cannot send reminders, check-ins or start messages or refresh announcements', async t => {
    const calls = [];
    for (const [id, fields] of Object.entries({
        upcoming: { private: true, startDate: inHours(2), registrationDeadline: inHours(-1), reminderHours: [24] },
        starting: { visibility: 'private', startDate: inHours(0), discordScheduledEventId: 'old', checkinEnabled: true }
    })) {
        await storeEvent(id, fields);
        t.after(() => removeEvent(id));
    }
    await bot.checkReminders({ now: NOW, canInvite: () => true, settings: { reminderEnabled: true, eventStartNotifications: true },
        send: user => calls.push(['send', user]), refresh: id => calls.push(['refresh', id]),
        scheduledStatus: event => calls.push(['schedule', event.title]) });
    assert.deepEqual(calls, []);
});

test('a reminder stored as sent is not sent again after a restart', async () => {
    await storeEvent('restart', { startDate: inHours(2), reminderHours: [{ hours: 24, sent: true }] });
    try {
        assert.deepEqual(await runPass(), []);
    } finally {
        await removeEvent('restart');
    }
});

test('a due reminder goes out once and is stored as sent before the DMs', async () => {
    await storeEvent('due', { startDate: inHours(2), reminderHours: [{ hours: 24, sent: false }, { hours: 1, sent: false }] });
    try {
        const first = await runPass(async () => {
            assert.equal((await storedEvent('due')).reminderHours[0].sent, true, 'marked before the DM');
        });
        assert.equal(first.length, 1);
        assert.equal(first[0].userId, PARTICIPANT);
        assert.match(textOf(first[0].message), /Erinnerung/);
        assert.deepEqual((await storedEvent('due')).reminderHours, [{ hours: 24, sent: true }, { hours: 1, sent: false }]);

        assert.deepEqual(await runPass(), []);
    } finally {
        await removeEvent('due');
    }
});

test('reminders that are due together go out as one DM', async () => {
    // e.g. after a downtime: 24 h and 1 h are both reached
    await storeEvent('together', { startDate: inHours(0.5), reminderHours: [{ hours: 24, sent: false }, { hours: 1, sent: false }] });
    try {
        assert.equal((await runPass()).length, 1);
        assert.deepEqual((await storedEvent('together')).reminderHours, [{ hours: 24, sent: true }, { hours: 1, sent: true }]);
    } finally {
        await removeEvent('together');
    }
});

test('a legacy number reminder is stored as a list marked as sent', async () => {
    await storeEvent('legacy', { startDate: inHours(2), reminderHours: 24 });
    try {
        assert.equal((await runPass()).length, 1);
        assert.deepEqual((await storedEvent('legacy')).reminderHours, [{ hours: 24, sent: true }]);
    } finally {
        await removeEvent('legacy');
    }
});

test('the start notification goes out once and is marked before the DMs', async () => {
    await storeEvent('started', { startDate: inHours(-0.02), reminderHours: [] });
    try {
        const first = await runPass(async () => {
            assert.equal((await storedEvent('started')).eventStartNotificationSent, true, 'marked before the DM');
        });
        assert.equal(first.length, 1);
        assert.match(first[0].message, /hat gerade begonnen/);
        assert.deepEqual(await runPass(), []);
    } finally {
        await removeEvent('started');
    }
});

test('the announcement is refreshed once when the registration deadline passes (W-03)', async () => {
    const refreshed = [];
    const pass = () => bot.checkReminders({ now: NOW, send: async () => {}, refresh: (eventId) => refreshed.push(eventId) });
    await storeEvent('deadline-open', { startDate: inHours(48), registrationDeadline: inHours(1), registrationClosedRefreshed: false });
    try {
        await pass();
        assert.deepEqual(refreshed, [], 'not before the deadline');
    } finally {
        await removeEvent('deadline-open');
    }

    await storeEvent('deadline-passed', { startDate: inHours(48), registrationDeadline: inHours(-1), registrationClosedRefreshed: false });
    try {
        await pass();
        assert.deepEqual(refreshed, ['deadline-passed']);
        assert.equal((await storedEvent('deadline-passed')).registrationClosedRefreshed, true);
        await pass();
        assert.deepEqual(refreshed, ['deadline-passed'], 'only once');
    } finally {
        await removeEvent('deadline-passed');
    }
});

// ── DM choices (W-16) ───────────────────────────────────────────────────

const OPTED_OUT = '200000000000000011';

/** A second accepted participant who switched reminders off. */
async function storeOptedOut(eventId) {
    await setDoc(doc(db, 'users', OPTED_OUT), { id: OPTED_OUT, notifications: { reminders: false } });
    await setDoc(doc(db, 'registrations', `reg-${eventId}-off`), { eventId, userId: OPTED_OUT, status: 'accepted' });
}

test('a member with reminders off gets neither the reminder nor the start DM (W-16)', async () => {
    await storeEvent('w16-due', { startDate: inHours(2), reminderHours: [{ hours: 24, sent: false }] });
    await storeOptedOut('w16-due');
    try {
        const reminder = await runPass();
        assert.deepEqual(reminder.map(dm => dm.userId), [PARTICIPANT]);
        assert.deepEqual((await storedEvent('w16-due')).reminderHours, [{ hours: 24, sent: true }]);
    } finally {
        await removeEvent('w16-due');
        await deleteDoc(doc(db, 'registrations', 'reg-w16-due-off'));
    }

    await storeEvent('w16-start', { startDate: inHours(-0.02), reminderHours: [] });
    await storeOptedOut('w16-start');
    try {
        const start = await runPass();
        assert.deepEqual(start.map(dm => dm.userId), [PARTICIPANT]);
        assert.equal((await storedEvent('w16-start')).eventStartNotificationSent, true);
    } finally {
        await removeEvent('w16-start');
        await deleteDoc(doc(db, 'registrations', 'reg-w16-start-off'));
    }
});

test('a reminder counts as sent even when every participant switched reminders off (W-16)', async () => {
    await storeEvent('w16-all', { startDate: inHours(2), reminderHours: [{ hours: 24, sent: false }] });
    await setDoc(doc(db, 'users', PARTICIPANT), { id: PARTICIPANT, notifications: { reminders: false } });
    try {
        assert.deepEqual(await runPass(), []);
        assert.deepEqual((await storedEvent('w16-all')).reminderHours, [{ hours: 24, sent: true }]);
    } finally {
        await removeEvent('w16-all');
        await deleteDoc(doc(db, 'users', PARTICIPANT));
    }
});

// ── Bot center switches (B-02) ──────────────────────────────────────────

const { normalizeBotSettings } = require('../utils/botSettings');

/** One pass with the given bot center settings; returns the DMs. */
async function runPassWith(changes, refresh = () => {}) {
    const sent = [];
    await bot.checkReminders({
        now: NOW,
        settings: normalizeBotSettings(changes),
        send: async (userId, message) => { sent.push({ userId, message }); },
        refresh
    });
    return sent;
}

test('reminders off: a due reminder is dropped and not sent after switching on again', async () => {
    await storeEvent('rem-off', { startDate: inHours(2), reminderHours: [{ hours: 24, sent: false }] });
    try {
        assert.deepEqual(await runPassWith({ reminderEnabled: false }), []);
        assert.deepEqual((await storedEvent('rem-off')).reminderHours, [{ hours: 24, sent: true }]);
        assert.deepEqual(await runPassWith({ reminderEnabled: true }), [], 'no late reminder');
    } finally {
        await removeEvent('rem-off');
    }
});

test('start notifications off: no start DM, and none later', async () => {
    await storeEvent('start-off', { startDate: inHours(-0.02), reminderHours: [] });
    try {
        assert.deepEqual(await runPassWith({ eventStartNotifications: false }), []);
        assert.equal((await storedEvent('start-off')).eventStartNotificationSent, true);
        assert.deepEqual(await runPassWith({ eventStartNotifications: true }), []);
    } finally {
        await removeEvent('start-off');
    }
});

test('reminders off leave the start DM alone, start notifications off leave reminders alone', async () => {
    await storeEvent('mixed', { startDate: inHours(-0.02), reminderHours: [] });
    try {
        const sent = await runPassWith({ reminderEnabled: false });
        assert.equal(sent.length, 1);
        assert.match(sent[0].message, /hat gerade begonnen/);
    } finally {
        await removeEvent('mixed');
    }
    await storeEvent('mixed-2', { startDate: inHours(2), reminderHours: [{ hours: 24, sent: false }] });
    try {
        const sent = await runPassWith({ eventStartNotifications: false });
        assert.equal(sent.length, 1);
        assert.match(textOf(sent[0].message), /Erinnerung/);
    } finally {
        await removeEvent('mixed-2');
    }
});

test('the deadline refresh runs with reminders off', async () => {
    const refreshed = [];
    await storeEvent('deadline-rem-off', { startDate: inHours(48), registrationDeadline: inHours(-1), registrationClosedRefreshed: false });
    try {
        await runPassWith({ reminderEnabled: false, eventStartNotifications: false }, (eventId) => refreshed.push(eventId));
        assert.deepEqual(refreshed, ['deadline-rem-off']);
    } finally {
        await removeEvent('deadline-rem-off');
    }
});

test('the reminder switch no longer stops the scheduler (it also closes announcements at the deadline)', () => {
    const fs = require('fs');
    // The function lives in bot.js or, since the split (B-01), in one of the bot/ modules
    const repo = path.join(__dirname, '..');
    const botDir = path.join(repo, 'bot');
    const candidates = ['bot.js', ...(fs.existsSync(botDir) ? fs.readdirSync(botDir).map(name => `bot/${name}`) : [])];
    const source = candidates.map(file => fs.readFileSync(path.join(repo, file), 'utf8').replace(/\r\n/g, '\n'))
        .find(text => text.includes('async function applyBotSettings')) || '';
    const start = source.indexOf('async function applyBotSettings');
    const body = source.slice(start, source.indexOf('\n}\n', start));
    assert.ok(body.length > 100, 'applyBotSettings found');
    assert.equal(/clearInterval\(reminderInterval\)|startReminderScheduler\(|stopReminderScheduler\(/.test(body), false,
        'applyBotSettings must not start or stop the reminder scheduler; reminderEnabled is checked inside checkReminders (B-02)');
});

// ── Check-in invitations (B-07) ─────────────────────────────────────────

const CHECKIN = { checkinEnabled: true, checkinCode: '123456', reminderHours: [] };
const textOf = (message) => (typeof message === 'string' ? message : message.content);
const hasCheckinButton = (message) => typeof message !== 'string'
    && message.components.some(row => row.toJSON().components.some(button => button.custom_id && button.custom_id.startsWith('event_checkin:')));
const registrationOf = async (id) => (await getDoc(doc(db, 'registrations', id))).data();

/** One pass where the bot can send, with bot center changes; returns the DMs. */
async function runCheckinPass(changes = {}, { canInvite = () => true, onSend = async () => {}, now = NOW } = {}) {
    const sent = [];
    await bot.checkReminders({
        now,
        settings: normalizeBotSettings(changes),
        send: async (userId, message) => { await onSend(userId, message); sent.push({ userId, message }); },
        refresh: () => {},
        canInvite
    });
    return sent;
}

test('an event with check-in starts: one DM with start text and button, marked before it', async () => {
    await storeEvent('ci-start', { startDate: inHours(-0.02), endDate: inHours(2), ...CHECKIN });
    try {
        const sent = await runCheckinPass({}, {
            onSend: async () => assert.ok((await registrationOf('reg-ci-start')).checkinInvitedAt, 'marked before the DM')
        });
        assert.equal(sent.length, 1);
        assert.equal(sent[0].userId, PARTICIPANT);
        assert.ok(hasCheckinButton(sent[0].message));
        assert.match(textOf(sent[0].message), /hat gerade begonnen/);

        assert.deepEqual(await runCheckinPass(), [], 'no second invitation');
    } finally {
        await removeEvent('ci-start');
    }
});

test('start notifications off or reminders off: the invitation still goes out', async () => {
    await storeEvent('ci-switch', { startDate: inHours(-0.02), endDate: inHours(2), ...CHECKIN });
    try {
        const sent = await runCheckinPass({ eventStartNotifications: false });
        assert.equal(sent.length, 1);
        assert.ok(hasCheckinButton(sent[0].message));
        assert.match(textOf(sent[0].message), /läuft – checke jetzt ein/);
    } finally {
        await removeEvent('ci-switch');
    }

    await storeEvent('ci-optout', { startDate: inHours(-0.02), endDate: inHours(2), ...CHECKIN });
    await storeOptedOut('ci-optout');
    try {
        const sent = await runCheckinPass();
        assert.equal(sent.length, 2, 'one DM per member');
        const byUser = Object.fromEntries(sent.map(dm => [dm.userId, dm.message]));
        assert.match(textOf(byUser[PARTICIPANT]), /hat gerade begonnen/);
        assert.match(textOf(byUser[OPTED_OUT]), /läuft – checke jetzt ein/);
        assert.ok(hasCheckinButton(byUser[PARTICIPANT]) && hasCheckinButton(byUser[OPTED_OUT]));
    } finally {
        await removeEvent('ci-optout');
        await deleteDoc(doc(db, 'registrations', 'reg-ci-optout-off'));
    }
});

test('an event without check-in keeps the plain start DM', async () => {
    await storeEvent('ci-none', { startDate: inHours(-0.02), endDate: inHours(2), reminderHours: [] });
    try {
        const sent = await runCheckinPass();
        assert.equal(sent.length, 1);
        assert.equal(typeof sent[0].message, 'string');
        assert.equal((await registrationOf('reg-ci-none')).checkinInvitedAt, undefined);
    } finally {
        await removeEvent('ci-none');
    }
});

test('while the event runs, late accepts are invited; checked-in and invited members are not', async () => {
    await storeEvent('ci-late', { startDate: inHours(-1), endDate: inHours(1), eventStartNotificationSent: true, ...CHECKIN });
    await setDoc(doc(db, 'registrations', 'reg-ci-late-checked'), { eventId: 'ci-late', userId: 'u-checked', status: 'accepted', checkedIn: true });
    await setDoc(doc(db, 'registrations', 'reg-ci-late-invited'), { eventId: 'ci-late', userId: 'u-invited', status: 'accepted', checkinInvitedAt: inHours(-1) });
    await setDoc(doc(db, 'registrations', 'reg-ci-late-pending'), { eventId: 'ci-late', userId: 'u-pending', status: 'pending' });
    try {
        const sent = await runCheckinPass();
        assert.deepEqual(sent.map(dm => dm.userId), [PARTICIPANT]);
        assert.match(textOf(sent[0].message), /läuft – checke jetzt ein/, 'no start text after the start window');

        // The pending member is accepted later -> invited in the next pass
        await setDoc(doc(db, 'registrations', 'reg-ci-late-pending'), { eventId: 'ci-late', userId: 'u-pending', status: 'accepted' });
        assert.deepEqual((await runCheckinPass()).map(dm => dm.userId), ['u-pending']);
    } finally {
        await removeEvent('ci-late');
        for (const id of ['checked', 'invited', 'pending']) await deleteDoc(doc(db, 'registrations', `reg-ci-late-${id}`));
    }
});

test('no invitation before the start or after the end', async () => {
    await storeEvent('ci-future', { startDate: inHours(1), endDate: inHours(3), ...CHECKIN });
    try {
        assert.deepEqual(await runCheckinPass(), []);
    } finally {
        await removeEvent('ci-future');
    }
    await storeEvent('ci-over', { startDate: inHours(-4), endDate: inHours(-1), eventStartNotificationSent: true, ...CHECKIN });
    try {
        assert.deepEqual(await runCheckinPass(), []);
        assert.equal((await registrationOf('reg-ci-over')).checkinInvitedAt, undefined);
    } finally {
        await removeEvent('ci-over');
    }
});

test('bot offline: nothing is marked, the invitation follows once the bot is back', async () => {
    await storeEvent('ci-offline', { startDate: inHours(-0.02), endDate: inHours(2), ...CHECKIN });
    try {
        const offline = await runCheckinPass({}, { canInvite: () => false });
        assert.equal(offline.length, 1, 'plain start DM (it fails on its own while offline)');
        assert.equal(hasCheckinButton(offline[0].message), false);
        assert.equal((await registrationOf('reg-ci-offline')).checkinInvitedAt, undefined);

        const later = new Date(NOW.getTime() + 0.5 * HOUR);
        const online = await runCheckinPass({}, { now: later });
        assert.equal(online.length, 1);
        assert.ok(hasCheckinButton(online[0].message));
    } finally {
        await removeEvent('ci-offline');
    }
});

// ── Reminder buttons (B-08) ─────────────────────────────────────────────

const { buildReminderMessage } = require('../bot/scheduler');
const { buildEventUrl } = require('../utils/eventUrl');

const buttonsOfPayload = (payload) => payload.components.flatMap(row => row.toJSON().components);

test('the reminder keeps its text and offers „Zum Event“ and „Ich kann doch nicht“', () => {
    const payload = buildReminderMessage({ title: 'Raid-Nacht', startDate: inHours(2) }, 'rb-ev', NOW);

    assert.match(payload.content, /^⏰ \*\*Erinnerung!\*\* Das Event \*\*Raid-Nacht\*\* startet am .+\. Sei bereit!$/);
    const buttons = buttonsOfPayload(payload);
    assert.deepEqual(buttons.map(button => button.label), ['Zum Event', 'Ich kann doch nicht']);
    assert.equal(buttons[0].url, buildEventUrl('rb-ev'));
    assert.equal(buttons[1].custom_id, 'my_leave:rb-ev');
    assert.ok(!buttons.some(button => /Kalender/.test(button.label)), 'no calendar button');
});

test('after the unregister deadline the reminder only links the event', () => {
    const closed = buildReminderMessage({ title: 'Raid-Nacht', startDate: inHours(1), unregisterDeadline: inHours(-12) }, 'rb-ev', NOW);
    assert.deepEqual(buttonsOfPayload(closed).map(button => button.label), ['Zum Event']);

    const open = buildReminderMessage({ title: 'Raid-Nacht', startDate: inHours(30), unregisterDeadline: inHours(12) }, 'rb-ev', NOW);
    assert.deepEqual(buttonsOfPayload(open).map(button => button.label), ['Zum Event', 'Ich kann doch nicht']);
});

test('a due reminder goes out with its buttons', async () => {
    await storeEvent('rb-due', { startDate: inHours(2), reminderHours: [{ hours: 24, sent: false }] });
    try {
        const [dm] = await runPass();
        assert.equal(dm.userId, PARTICIPANT);
        assert.match(dm.message.content, /Erinnerung/);
        assert.deepEqual(buttonsOfPayload(dm.message).map(button => button.label), ['Zum Event', 'Ich kann doch nicht']);
    } finally {
        await removeEvent('rb-due');
    }
});

// "Ich kann doch nicht" is the my_leave button of /my-events; asking, cancelling and confirming
// without a guild member (as in a DM) are pinned in test/myEventsCommand.test.js

const { createFakeInteraction, dispatchInteraction } = require('./helpers');

/** Click a button in a DM (no member) and wait for the answer after a defer. */
async function clickInDm(customId, userId) {
    const interaction = createFakeInteraction({ kind: 'button', customId, userId });
    await dispatchInteraction(bot.client, interaction);
    const start = Date.now();
    while (!interaction.calls.some(([name]) => name === 'editReply') && Date.now() - start < 3000) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    return interaction.calls.find(([name]) => name === 'editReply')?.[1].content;
}

test('confirming from the reminder lets the waitlist move up', async () => {
    await setDoc(doc(db, 'events', 'rb-full'), {
        title: 'Raid-Nacht', status: 'active', approvalMode: 'instant', maxParticipants: 1,
        startDate: new Date(Date.now() + 2 * HOUR).toISOString()
    });
    await setDoc(doc(db, 'registrations', 'rb-full-me'), { eventId: 'rb-full', userId: 'rb-me', status: 'accepted', createdAt: inHours(-48) });
    await setDoc(doc(db, 'registrations', 'rb-full-wait'), { eventId: 'rb-full', userId: 'rb-wait', status: 'waitlisted', createdAt: inHours(-24) });

    const answer = await clickInDm('slot_leave:rb-full', 'rb-me');

    assert.equal(answer, '✅ Du wurdest von **Raid-Nacht** abgemeldet.');
    assert.equal((await getDoc(doc(db, 'registrations', 'rb-full-me'))).exists(), false);
    const start = Date.now();
    let moved;
    // Two hours before the start the place is offered until one hour before it (B-15)
    do {
        moved = (await getDoc(doc(db, 'registrations', 'rb-full-wait'))).data().status;
        if (moved !== 'offered') await new Promise(resolve => setTimeout(resolve, 20));
    } while (moved !== 'offered' && Date.now() - start < 3000);
    assert.equal(moved, 'offered');
});

test('confirming an old reminder after the unregister deadline is refused', async () => {
    await setDoc(doc(db, 'events', 'rb-closed'), {
        title: 'Raid-Nacht', status: 'active', startDate: new Date(Date.now() + 2 * HOUR).toISOString(),
        unregisterDeadline: new Date(Date.now() - HOUR).toISOString()
    });
    await setDoc(doc(db, 'registrations', 'rb-closed-me'), { eventId: 'rb-closed', userId: 'rb-me', status: 'accepted' });

    const answer = await clickInDm('slot_leave:rb-closed', 'rb-me');

    assert.equal(answer, '❌ Abmelden ist nicht mehr möglich. Wende dich an einen Admin.');
    assert.equal((await getDoc(doc(db, 'registrations', 'rb-closed-me'))).exists(), true);
});

// ── Discord server event status (B-09) ─────────────────────────────────

/** One pass with a recording status function; returns its calls as [eventId, target]. */
async function runStatusPass(answer = (event, target) => target, now = NOW) {
    const calls = [];
    await bot.checkReminders({
        now,
        settings: normalizeBotSettings({}),
        send: async () => {},
        refresh: () => {},
        canInvite: () => false,
        scheduledStatus: async (event, target) => { calls.push([event.id, target]); return answer(event, target); }
    });
    return calls;
}

const SYNCED = { discordScheduledEventId: 'se-1', discordScheduledEventStatus: 'scheduled', reminderHours: [], eventStartNotificationSent: true };

test('a synced event that started is set running and stored as active', async () => {
    await storeEvent('se-start', { ...SYNCED, startDate: inHours(-0.5), endDate: inHours(2) });
    try {
        assert.deepEqual(await runStatusPass(), [['se-start', 'active']]);
        assert.equal((await storedEvent('se-start')).discordScheduledEventStatus, 'active');
        assert.deepEqual(await runStatusPass(), [], 'no call once it is active');
    } finally {
        await removeEvent('se-start');
    }
});

test('a synced event that is over is completed, also without an end date', async () => {
    await storeEvent('se-over', { ...SYNCED, discordScheduledEventStatus: 'active', startDate: inHours(-4), endDate: inHours(-1) });
    await storeEvent('se-noend', { ...SYNCED, startDate: inHours(-3) });
    try {
        const calls = await runStatusPass();
        assert.deepEqual(calls.sort(), [['se-noend', 'completed'], ['se-over', 'completed']]);
        assert.equal((await storedEvent('se-over')).discordScheduledEventStatus, 'completed');
        assert.equal((await storedEvent('se-noend')).discordScheduledEventStatus, 'completed');
        assert.deepEqual(await runStatusPass(), []);
    } finally {
        await removeEvent('se-over');
        await removeEvent('se-noend');
    }
});

test('offline stores nothing and the next pass tries again; gone forgets the link', async () => {
    await storeEvent('se-offline', { ...SYNCED, startDate: inHours(-0.5), endDate: inHours(2) });
    await storeEvent('se-gone', { ...SYNCED, startDate: inHours(-0.5), endDate: inHours(2) });
    try {
        const offline = await runStatusPass((event) => (event.id === 'se-gone' ? 'gone' : false));
        assert.equal(offline.length, 2);
        assert.equal((await storedEvent('se-offline')).discordScheduledEventStatus, 'scheduled');
        const gone = await storedEvent('se-gone');
        assert.deepEqual([gone.discordScheduledEventId, gone.discordScheduledEventStatus], [null, null]);

        assert.deepEqual(await runStatusPass(), [['se-offline', 'active']], 'tried again, the forgotten one not');
    } finally {
        await removeEvent('se-offline');
        await removeEvent('se-gone');
    }
});

test('unsynced and not yet started events get no status call', async () => {
    await storeEvent('se-none', { reminderHours: [], eventStartNotificationSent: true, startDate: inHours(-0.5), endDate: inHours(2) });
    await storeEvent('se-later', { ...SYNCED, startDate: inHours(5), endDate: inHours(7) });
    try {
        assert.deepEqual(await runStatusPass(), []);
    } finally {
        await removeEvent('se-none');
        await removeEvent('se-later');
    }
});

// ── Closing the discussion thread after the event (#169) ────────────────

/** One pass with a recording thread closer; returns its calls as event ids. */
async function runThreadPass(answer = () => 'closed') {
    const calls = [];
    await bot.checkReminders({
        now: NOW,
        settings: normalizeBotSettings({}),
        send: async () => {},
        refresh: () => {},
        canInvite: () => false,
        scheduledStatus: async () => false,
        closeThread: async (thread, event) => { calls.push(event.id); return answer(event); }
    });
    return calls;
}

const THREADED = { discordThread: { guildId: 'g', threadId: 't' }, reminderHours: [], eventStartNotificationSent: true };

test('the thread of an event that is over is closed once', async () => {
    await storeEvent('th-over', { ...THREADED, startDate: inHours(-4), endDate: inHours(-1) });
    await storeEvent('th-running', { ...THREADED, startDate: inHours(-1), endDate: inHours(1) });
    await storeEvent('th-none', { reminderHours: [], eventStartNotificationSent: true, startDate: inHours(-4), endDate: inHours(-1) });
    try {
        assert.deepEqual(await runThreadPass(), ['th-over']);
        assert.equal((await storedEvent('th-over')).discordThreadClosed, true);
        assert.deepEqual(await runThreadPass(), [], 'no second call');
    } finally {
        await removeEvent('th-over');
        await removeEvent('th-running');
        await removeEvent('th-none');
    }
});

test('a failed close is tried again, archived or gone counts as done', async () => {
    await storeEvent('th-fail', { ...THREADED, startDate: inHours(-4), endDate: inHours(-1) });
    try {
        assert.deepEqual(await runThreadPass(() => false), ['th-fail']);
        assert.notEqual((await storedEvent('th-fail')).discordThreadClosed, true);
        assert.deepEqual(await runThreadPass(() => 'archived'), ['th-fail']);
        assert.equal((await storedEvent('th-fail')).discordThreadClosed, true);
    } finally {
        await removeEvent('th-fail');
    }
});
