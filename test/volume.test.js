const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createTempDir, repoPath, runNode, parseLastLine } = require('./helpers');
const { buildVolumeData } = require('../dev/volumeData');
const { findMember, findLoadTestPersona, LOAD_USER_MAX } = require('../dev/mockGuild');

const NOW = new Date('2026-06-15T12:00:00.000Z');
const OCCUPYING = ['pending', 'accepted', 'offered'];

test('the volume data has the requested amounts, all under volume- ids', () => {
    const data = buildVolumeData({ events: 20, perEvent: 15, users: 100, commentsPerEvent: 2, now: NOW });

    assert.equal(Object.keys(data.users).length, 100);
    assert.equal(Object.keys(data.events).length, 20);
    assert.equal(Object.keys(data.registrations).length, 20 * 15);
    assert.equal(Object.keys(data.comments).length, 20 * 2);
    for (const name of ['events', 'registrations', 'comments']) {
        assert.ok(Object.keys(data[name]).every(id => id.startsWith('volume-')), name);
    }
});

test('volume registrations belong to load-test accounts, each once per event', () => {
    const data = buildVolumeData({ events: 10, perEvent: 30, users: 40, now: NOW });

    const perEvent = new Map();
    for (const registration of Object.values(data.registrations)) {
        assert.ok(findMember(registration.userId), registration.userId);
        assert.ok(data.users[registration.userId], registration.userId);
        assert.ok(data.events[registration.eventId], registration.eventId);
        const seen = perEvent.get(registration.eventId) || new Set();
        assert.ok(!seen.has(registration.userId), `${registration.userId} twice in ${registration.eventId}`);
        seen.add(registration.userId);
        perEvent.set(registration.eventId, seen);
    }
});

test('past volume events are archived, upcoming ones active and never overbooked', () => {
    const data = buildVolumeData({ events: 30, perEvent: 20, users: 50, now: NOW });
    const events = Object.entries(data.events);
    const upcoming = events.filter(([, event]) => new Date(event.startDate) > NOW);
    const past = events.filter(([, event]) => new Date(event.startDate) <= NOW);

    assert.ok(upcoming.length > 0 && past.length > upcoming.length, `${upcoming.length} upcoming, ${past.length} past`);
    assert.ok(past.every(([, event]) => event.status === 'archived' && new Date(event.endDate) < NOW));
    for (const [id, event] of upcoming) {
        assert.equal(event.status, 'active', id);
        const taken = Object.values(data.registrations).filter(r => r.eventId === id && OCCUPYING.includes(r.status)).length;
        assert.ok(event.maxParticipants === 0 || taken < event.maxParticipants, `${id}: ${taken} of ${event.maxParticipants}`);
    }
});

test('no volume document is dated after now, also for upcoming events and large amounts', () => {
    const data = buildVolumeData({ events: 25, perEvent: 3000, users: 3000, commentsPerEvent: 200, now: NOW });
    for (const name of ['users', 'events', 'registrations', 'comments']) {
        for (const [id, fields] of Object.entries(data[name])) {
            for (const key of ['createdAt', 'updatedAt', 'checkedInAt']) {
                if (fields[key]) assert.ok(new Date(fields[key]) <= NOW, `${name}/${id}.${key} = ${fields[key]}`);
            }
        }
    }
});

test('an event is created before its registrations, and the registrations keep their order', () => {
    const data = buildVolumeData({ events: 10, perEvent: 50, users: 60, now: NOW });
    for (const [eventId, event] of Object.entries(data.events)) {
        const times = Object.entries(data.registrations)
            .filter(([, registration]) => registration.eventId === eventId)
            .sort(([a], [b]) => Number(a.split('-').pop()) - Number(b.split('-').pop()))
            .map(([, registration]) => new Date(registration.createdAt).getTime());
        assert.ok(new Date(event.createdAt).getTime() < times[0], eventId);
        assert.ok(times.every((time, index) => index === 0 || time > times[index - 1]), `${eventId}: order`);
    }
});

test('the volume data is the same for the same input, so a second run overwrites instead of doubling', () => {
    const first = buildVolumeData({ events: 5, perEvent: 4, users: 10, now: NOW });
    const second = buildVolumeData({ events: 5, perEvent: 4, users: 10, now: NOW });
    assert.deepEqual(Object.keys(second.registrations), Object.keys(first.registrations));
});

test('impossible volume requests are refused', () => {
    assert.throws(() => buildVolumeData({ events: 1, perEvent: 11, users: 10, now: NOW }), /perEvent/);
    assert.throws(() => buildVolumeData({ events: 1, perEvent: 1, users: LOAD_USER_MAX + 1, now: NOW }), /users/);
    assert.throws(() => buildVolumeData({ events: 0, perEvent: 1, users: 1, now: NOW }), /events/);
});

test('npm run dev:volume writes the volume into the mock database, twice without doubling', () => {
    const dbPath = path.join(createTempDir('volume'), 'volume.sqlite');
    const env = { DEV_SQLITE_PATH: dbPath };
    const add = `require(${repoPath('dev/volume')}).addVolume({ events: 4, perEvent: 3, users: 6, commentsPerEvent: 1 })
        .then(counts => console.log(JSON.stringify(counts)))`;
    const count = `process.env.DEV_MOCK = 'true';
        require(${repoPath('dev/mockMode')});
        const { db, collection, getDocs } = require(${repoPath('firebaseAdmin')});
        Promise.all(['events', 'registrations', 'users', 'comments'].map(name => getDocs(collection(db, name))))
            .then(([events, registrations, users, comments]) => console.log(JSON.stringify({
                events: events.docs.filter(d => d.id.startsWith('volume-')).length,
                registrations: registrations.docs.filter(d => d.id.startsWith('volume-')).length,
                users: users.size,
                comments: comments.docs.filter(d => d.id.startsWith('volume-')).length
            })))`;

    // The second run keeps the existing profiles of the load accounts
    for (const users of [6, 0]) {
        const result = runNode(add, env);
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(parseLastLine(result.stdout), { users, events: 4, registrations: 12, comments: 4 });
    }
    const stored = runNode(count, env);
    assert.equal(stored.status, 0, stored.stderr);
    assert.deepEqual(parseLastLine(stored.stdout), { events: 4, registrations: 12, users: 6, comments: 4 });
});

test('npm run dev:volume keeps what a load account stored in its profile', () => {
    const dbPath = path.join(createTempDir('volume-keep'), 'volume.sqlite');
    const env = { DEV_SQLITE_PATH: dbPath };
    const add = (users) => `require(${repoPath('dev/volume')}).addVolume({ events: 1, perEvent: 1, users: ${users}, commentsPerEvent: 0 })
        .then(counts => console.log(JSON.stringify(counts)))`;
    const db = `process.env.DEV_MOCK = 'true';
        require(${repoPath('dev/mockMode')});
        const { db, doc, getDoc, updateDoc } = require(${repoPath('firebaseAdmin')});
        const ref = doc(db, 'users', ${JSON.stringify(findLoadTestPersona('load-1').userId)});`;

    assert.equal(runNode(add(2), env).status, 0);
    const accept = runNode(`${db} updateDoc(ref, { privacyAcceptedVersion: '2026-01' }).then(() => console.log('{}'))`, env);
    assert.equal(accept.status, 0, accept.stderr);

    const again = runNode(add(3), env);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(parseLastLine(again.stdout).users, 1, 'only the new account gets a profile');
    const stored = runNode(`${db} getDoc(ref).then(snap => console.log(JSON.stringify(snap.data())))`, env);
    assert.equal(stored.status, 0, stored.stderr);
    assert.equal(parseLastLine(stored.stdout).privacyAcceptedVersion, '2026-01');
});

test('npm run dev:volume refuses to run in production', () => {
    const result = runNode(`require(${repoPath('dev/volume')})`, { NODE_ENV: 'production' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /DEV_MOCK=true ist in Produktion \(NODE_ENV=production\) nicht erlaubt/);
});
