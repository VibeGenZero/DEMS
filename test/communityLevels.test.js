const { test } = require('node:test');
const assert = require('node:assert/strict');
const { officialPlugin } = require('./officialPluginHelper');
const { register } = require('../plugins/community-levels/server');

const admin = { id: 'manager', isAdmin: true };
const alice = { id: 'alpha' };
const bob = { id: 'beta' };
const rules = { thresholds: [100, 250], attendancePoints: 90, checkinPoints: 10, ranking: true };
function setup() {
    const event = { id: 'e', status: 'archived', title: 'Winterfest', checkinEnabled: false };
    const registration = { id: 'r', userId: 'alpha', eventId: event.id, status: 'accepted', checkedIn: false };
    const rows = [registration];
    const app = officialPlugin(register, {
        events: { get: async id => id === event.id ? event : null, list: async () => [event] },
        registrations: { list: async ({ eventId, userId }) => rows.filter(row => row.eventId === eventId && (!userId || userId === row.userId)) }
    });
    const check = () => app.emit('registration.checkedIn', { registration, eventId: event.id });
    const end = () => app.emit('event.ended', { event });
    const correct = () => app.emit('registration.corrected', { registration, eventId: event.id });
    const read = (user = alice, query) => app.request('get', '/', user, {}, {}, query);
    const configure = (body = rules, user = admin) => app.request('put', '/settings', user, body);
    const visibility = (visible, user = alice) => app.request('put', '/visibility', user, { visible });
    return { app, event, registration, rows, check, end, correct, read, configure, visibility };
}

test('90 points plus 10 from a check-in unlock exactly one level even on repeated equivalent hooks', async () => {
    const { app, rows, registration, end, check, read, configure } = setup();
    await configure();
    await end();
    assert.deepEqual((await read()).progress, { points: 90, level: 0, next: 100, percent: 90 });
    registration.checkedIn = true;
    rows.push({ ...registration, id: 'duplicate' });
    await Promise.all([check(), check(), end()]);
    app.restart();
    await check();
    const row = await read();
    assert.deepEqual(row.progress, { points: 100, level: 1, next: 250, percent: 0 });
    assert.equal(row.activities.length, 2);
    const entries = await app.data.list('entries');
    assert.equal(new Set(entries.map(entry => entry.sourceId)).size, 2);
    assert.match((await app.card('profile:level', alice.id)).text, /Level 1/);
    assert.equal(app.audit.length, 1);
});

test('undo, rejection and cancellation append only compensating entries, at their original value', async () => {
    const { app, registration, event, end, check, correct, read, configure } = setup();
    await configure();
    event.checkinEnabled = true;
    await end();
    assert.equal((await read()).progress.points, 0);
    registration.checkedIn = true;
    await check();
    assert.equal((await read()).progress.points, 100);
    await configure({ ...rules, checkinPoints: 15 });
    registration.checkedIn = false;
    await Promise.all([correct(), correct()]);
    assert.equal((await read()).progress.points, 0);
    const entries = await app.data.list('entries');
    assert.deepEqual(entries.map(row => row.amount).sort((a, b) => a - b), [-90, -10, 10, 90]);
    for (const row of entries.filter(entry => entry.amount < 0)) {
        assert.equal(entries.find(item => item.id === row.reverses).amount, -row.amount);
    }
    await check();
    assert.equal((await read()).progress.points, 0);
    registration.checkedIn = true;
    await check();
    assert.equal((await read()).progress.points, 105);
    registration.status = 'rejected';
    await correct();
    assert.equal((await read()).progress.points, 0);
    registration.status = 'accepted';
    await correct();
    event.status = 'cancelled';
    await app.emit('event.cancelled', { event });
    assert.equal((await read()).progress.points, 0);
    const before = (await read()).activities;
    await app.emit('event.deleted', { eventId: event.id });
    assert.deepEqual((await read()).activities, before);
});

test('hiding an event masks its recorded activity title without removing earned points', async () => {
    const { end, event, read, app } = setup();
    await end();
    const before = await read();
    assert.equal(before.activities[0].title, event.title);
    for (const [field, value] of Object.entries({ hidden: true, isPrivate: true, private: true, visibility: 'private' })) {
        event[field] = value;
        app.restart();
        const hidden = await read();
        assert.deepEqual(hidden.progress, before.progress);
        assert.equal(hidden.activities[0].title, 'Event');
        delete event[field];
    }
    assert.equal((await read()).activities[0].title, event.title);
});

test('thresholds are positive and ordered, private histories never enter the opt-in ranking', async () => {
    const { registration, event, end, read, configure, visibility } = setup();
    await assert.rejects(configure(rules, alice), /Administrator/);
    for (const thresholds of [[], [0], [1, 1], [10, 2], [-10], [2.4], ['5']]) {
        await assert.rejects(configure({ ...rules, thresholds }), /Schwellen/);
    }
    for (const points of [-1, 0, 1.2, 1e12]) await assert.rejects(configure({ ...rules, attendancePoints: points }));
    await configure({ ...rules, thresholds: [55] });
    registration.checkedIn = true;
    await end();
    assert.deepEqual((await read()).progress, { level: 1, points: 100, next: null, percent: 100 });
    const stranger = await read(bob, { userId: alice.id });
    assert.deepEqual(stranger.activities, []);
    assert.deepEqual(stranger.ranking, []);
    assert.equal(JSON.stringify(stranger).includes(event.title), false);
    await visibility(true);
    assert.deepEqual((await read(bob)).ranking, [{ name: 'Spieler alpha', level: 1, points: 100 }]);
    await configure({ ...rules, ranking: false });
    assert.deepEqual((await read(bob)).ranking, []);
    await visibility(false);
    await configure();
    assert.deepEqual((await read(admin)).ranking, []);
    assert.deepEqual((await read(admin)).activities, []);
});
