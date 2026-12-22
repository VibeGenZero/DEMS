const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createTempDir } = require('./helpers');
const directory = createTempDir('delivery');
process.chdir(directory);
delete process.env.NODE_ENV;
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(directory, 'delivery.sqlite');
process.env.TIMEZONE = 'Europe/Berlin';

const { db, doc, setDoc } = require('../firebaseAdmin');
const { notifyMember } = require('../utils/memberNotices');
const { listNotifications } = require('../utils/inbox');
const night = new Date('2026-10-24T21:00:00Z'); // 23:00 in Berlin
const morning = new Date('2026-10-25T06:00:00Z'); // 07:00 after the autumn clock change
const settings = { frequency: 'instant', quiet: { start: '22:00', end: '07:00' } };
const sample = userId => ({ userId, type: 'registration', sourceId: 'reg', eventKey: 'accepted', message: 'Angemeldet' });

test('overnight quiet hours defer the Discord message but leave the selected web channel immediate', async () => {
    await setDoc(doc(db, 'users', 'quiet'), { delivery: settings });
    const result = await notifyMember(sample('quiet'), night);
    assert.equal(result.immediate, false);
    assert.equal((await listNotifications('quiet')).unread, 1);
    const { flushDeliveries } = require('../utils/notificationDelivery');
    let sent = 0;
    const send = async () => { sent++; return true; };
    await flushDeliveries({ now: night, send });
    assert.equal(sent, 0);
    await Promise.all([flushDeliveries({ now: morning, send }), flushDeliveries({ now: morning, send })]);
    assert.equal(sent, 1);
    delete require.cache[require.resolve('../utils/notificationDelivery')];
    await require('../utils/notificationDelivery').flushDeliveries({ now: morning, send });
    assert.equal(sent, 1);
});

test('one daily window per local date across both clock changes and one weekly window on Monday', () => {
    const { nextDelivery } = require('../utils/notificationDelivery');
    const daily = { frequency: 'daily', quiet: null };
    for (const [before, expected] of [
        ['2026-03-29T00:00Z', '2026-03-29T07:00:00.000Z'],
        ['2026-10-25T00:20Z', '2026-10-25T08:00:00.000Z'],
        ['2026-10-25T01:20Z', '2026-10-25T08:00:00.000Z'],
        ['2026-10-25T08:00Z', '2026-10-26T08:00:00.000Z']
    ]) assert.equal(nextDelivery(daily, new Date(before)), expected);
    assert.equal(nextDelivery({ frequency: 'weekly' }, night), '2026-10-26T08:00:00.000Z');
    const quiet = { start: '08:00', end: '07:00' };
    assert.equal(nextDelivery({ frequency: 'daily', quiet }, new Date('2026-10-25T01:20Z')), morning.toISOString());
    assert.equal(nextDelivery({ frequency: 'weekly', quiet }, new Date('2026-10-27T01:20Z')), '2026-10-27T06:00:00.000Z');
    assert.equal(nextDelivery(settings, morning), null);
});

test('disabled channels survive old DM settings, stale offers are dropped and an offline bot reports no success', async () => {
    const { effectiveDelivery, flushDeliveries } = require('../utils/notificationDelivery');
    const profile = { notifications: { reminders: false, changes: false, waitlist: false } };
    for (const type of ['reminder', 'change', 'waitlist']) assert.equal(effectiveDelivery(profile).channels[type].discord, false);
    await setDoc(doc(db, 'users', 'daily'), { delivery: { frequency: 'daily', channels: { registration: { web: false } } } });
    const notice = sample('daily');
    await notifyMember(notice, night);
    await notifyMember(notice, night);
    assert.equal((await listNotifications('daily')).unread, 0);
    await notifyMember({ ...notice, type: 'waitlist', eventKey: 'offer', message: 'Abgelaufen', expiresAt: morning.toISOString() }, night);
    const now = new Date('2026-10-25T09:00Z');
    const messages = [];
    assert.equal(await flushDeliveries({ now, send: async () => false }), 0);
    assert.equal(await flushDeliveries({ now, send: async (id, message) => { messages.push(message); return true; } }), 1);
    assert.equal(messages.length, 1);
    assert.doesNotMatch(messages[0], /Abgelaufen/);
    assert.equal(messages[0].split('Angemeldet').length, 2);
});

test('the real scheduler defers reminders during quiet hours and flushes once after waking', async () => {
    const { checkReminders } = require('../bot/scheduler');
    const eventId = 'later';
    const userId = 'sleeping';
    await setDoc(doc(db, 'users', userId), { delivery: settings });
    await setDoc(doc(db, 'events', eventId), { title: 'Spieleabend', status: 'active', startDate: '2026-10-25T13:00:00Z', reminderHours: [{ hours: 24, sent: false }] });
    await setDoc(doc(db, 'registrations', 'sleeping-reg'), { eventId, userId, status: 'accepted' });
    const sent = [];
    const send = async (id, message) => { sent.push({ id, message }); return true; };
    await checkReminders({ now: night, send });
    assert.equal(sent.length, 0);
    await checkReminders({ now: morning, send });
    await checkReminders({ now: morning, send });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].id, userId);
    assert.match(sent[0].message, /Spieleabend/);
    assert.equal((await listNotifications(userId)).unread, 1);
});

test('a queued offer is skipped once the member has accepted it', async () => {
    const { flushDeliveries } = require('../utils/notificationDelivery');
    const userId = 'changed';
    const expiresAt = '2026-10-25T16:00:00Z';
    await setDoc(doc(db, 'users', userId), { delivery: settings });
    await setDoc(doc(db, 'registrations', 'old'), { userId, status: 'offered', offer: { expiresAt } });
    await notifyMember({ ...sample(userId), type: 'waitlist', eventKey: 'offer', sourceId: 'old', expiresAt }, night);
    await setDoc(doc(db, 'registrations', 'old'), { userId, status: 'accepted' });
    let count = 0;
    await flushDeliveries({ now: morning, send: async () => { count++; return true; } });
    assert.equal(count, 0);
});

test('a queued digest rechecks that its event is still visible before sharing a title', async () => {
    const { flushDeliveries } = require('../utils/notificationDelivery');
    const userId = 'private-overnight';
    const target = { type: 'event', id: 'to-hide' };
    const source = doc(db, 'events', target.id);
    await setDoc(doc(db, 'users', userId), { delivery: settings });
    await setDoc(source, { status: 'active' });
    await notifyMember({ ...sample(userId), message: 'Geheimes Training', target }, night);
    await setDoc(source, { status: 'active', visibility: 'private' });
    const deliveries = [];
    await flushDeliveries({ now: morning, send: async (recipient, message) => {
        if (recipient === userId) deliveries.push(message);
        return true;
    } });
    assert.deepEqual(deliveries, []);
});
