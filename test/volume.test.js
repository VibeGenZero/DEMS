const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createTempDir, repoPath, runNode, parseLastLine } = require('./helpers');
const { buildVolumeData } = require('../dev/volumeData');
const { findMember, LOAD_USER_MAX } = require('../dev/mockGuild');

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

    for (let run = 0; run < 2; run++) {
        const result = runNode(add, env);
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(parseLastLine(result.stdout), { users: 6, events: 4, registrations: 12, comments: 4 });
    }
    const stored = runNode(count, env);
    assert.equal(stored.status, 0, stored.stderr);
    assert.deepEqual(parseLastLine(stored.stdout), { events: 4, registrations: 12, users: 6, comments: 4 });
});

test('npm run dev:volume refuses to run in production', () => {
    const result = runNode(`require(${repoPath('dev/volume')})`, { NODE_ENV: 'production' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /DEV_MOCK=true ist in Produktion \(NODE_ENV=production\) nicht erlaubt/);
});
