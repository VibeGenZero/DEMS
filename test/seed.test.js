const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createTempDir, repoPath, runNode } = require('./helpers');

// Mock mode with an own database; the empty cwd keeps a local .env out
const tmpDir = createTempDir('seed');
process.chdir(tmpDir);
delete process.env.NODE_ENV;
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(tmpDir, 'seed.sqlite');

const { seedIfEmpty, resetAndSeed } = require('../dev/seed');
const { EVENT_ID, SERIES_EVENT_IDS, CHECKIN_CODE, POLL_ID, SUBMISSION_ID } = require('../dev/seedData');
const { PERSONAS } = require('../dev/mockGuild');
const { db, collection, doc, getDoc, getDocs, setDoc, deleteDoc } = require('../firebaseAdmin');

const EXPECTED_COUNTS = {
    events: 14,
    users: 12,
    registrations: 40,
    comments: 8,
    auditLogs: 10,
    polls: 2,
    pollVotes: 5,
    botMessages: 1,
    botSettings: 1,
    maintenanceSettings: 1,
    eventTemplates: 2,
    'plugin:event-submissions:submissions': 3,
    'plugin:badges:badges': 2,
    'plugin:badges:awards': 1,
    'plugin:event-feedback:answers': 2,
    'plugin:event-feedback:requests': 1,
    'plugin:spielesuche:games': 6,
    'plugin:spielesuche:seats': 17,
    'plugin:spielesuche:stats': 6,
    'plugin:spielesuche:votes': 7,
    'plugin:spielesuche:history': 4,
    'plugin:spielesuche:reports': 2,
    'plugin:spielesuche:bans': 1
};

async function countDocs(name) {
    return (await getDocs(collection(db, name))).size;
}

async function getEvent(id) {
    return (await getDoc(doc(db, 'events', id))).data();
}

async function registrationsOf(eventId) {
    const snapshot = await getDocs(collection(db, 'registrations'));
    return snapshot.docs.map(d => d.data()).filter(registration => registration.eventId === eventId);
}

test('seedIfEmpty fills an empty database', async () => {
    assert.deepEqual(await seedIfEmpty(), EXPECTED_COUNTS);
    for (const [name, expected] of Object.entries(EXPECTED_COUNTS)) {
        assert.equal(await countDocs(name), expected, name);
    }
});

test('the seed has a template with and one without slots for /event erstellen (B-13)', async () => {
    const templates = (await getDocs(collection(db, 'eventTemplates'))).docs.map(entry => entry.data());
    const withSlots = templates.filter(template => template.settings.slots.length > 0);
    const plain = templates.filter(template => template.settings.slots.length === 0);
    assert.equal(withSlots.length, 1);
    assert.equal(plain.length, 1);
    assert.ok(plain[0].settings.maxParticipants > 0, 'the plain template prefills the places');
});

test('the seed has an open poll with a future deadline for /abstimmungen (B-12)', async () => {
    const poll = (await getDoc(doc(db, 'polls', POLL_ID.OPEN))).data();
    assert.equal(poll.status, 'open');
    assert.ok(new Date(poll.deadline) > new Date(), 'deadline in the future');
    assert.ok(poll.options.length >= 2);
});

test('the raid announces in its own channel (B-11)', async () => {
    const { CHANNEL_ID } = require('../dev/mockGuild');
    assert.equal((await getEvent(EVENT_ID.ROLE)).announceChannelId, CHANNEL_ID.EVENTS);
    assert.notEqual(CHANNEL_ID.EVENTS, CHANNEL_ID.ANNOUNCEMENTS);
});

test('Elif has an open waitlist offer for the second training date (B-15)', async () => {
    const registration = (await registrationsOf(SERIES_EVENT_IDS[1])).find(entry => entry.userName === 'Elif');
    assert.equal(registration.status, 'offered');
    const expires = new Date(registration.offer.expiresAt);
    assert.ok(expires > new Date(), 'deadline ahead');
    assert.ok(expires < new Date((await getEvent(SERIES_EVENT_IDS[1])).startDate), 'before the start');
});

test('the seed has two badges of Badges, the founder badge awarded to the admin, and records both collections', async () => {
    const mori = PERSONAS.find(persona => persona.id === 'admin').userId;
    const founder = (await getDoc(doc(db, 'plugin:badges:badges', 'dev-badge-founder'))).data();
    assert.deepEqual([founder.name, founder.rule], ['Gründungsmitglied', { type: 'manual' }]);
    const regular = (await getDoc(doc(db, 'plugin:badges:badges', 'dev-badge-regular'))).data();
    assert.deepEqual(regular.rule, { type: 'participations', count: 2, category: null });
    const award = (await getDoc(doc(db, 'plugin:badges:awards', `dev-badge-founder_${mori}`))).data();
    assert.deepEqual([award.badgeId, award.userId, award.revokedAt], ['dev-badge-founder', mori, null]);
    const state = (await getDoc(doc(db, 'pluginState', 'badges'))).data();
    assert.deepEqual([...state.collections].sort(), ['awards', 'badges']);
});

test('the seed has two feedback answers for the archived event and records both collections', async () => {
    const answers = (await getDocs(collection(db, 'plugin:event-feedback:answers'))).docs.map(item => item.data());
    assert.deepEqual(answers.map(answer => [answer.eventId, answer.rating]).sort(), [['dev-event-archived', 4], ['dev-event-archived', 5]]);
    const state = (await getDoc(doc(db, 'pluginState', 'event-feedback'))).data();
    assert.deepEqual([...state.collections].sort(), ['answers', 'requests']);
});

test('the seed has open and rejected submissions of Event einreichen and records the collection', async () => {
    const submissions = 'plugin:event-submissions:submissions';
    const submission = async (id) => (await getDoc(doc(db, submissions, id))).data();
    const byPersona = (id) => PERSONAS.find(persona => persona.id === id).userId;
    assert.deepEqual([(await submission(SUBMISSION_ID.TOM)).userId, (await submission(SUBMISSION_ID.TOM)).status], [byPersona('member'), 'open']);
    assert.deepEqual([(await submission(SUBMISSION_ID.NEO)).userId, (await submission(SUBMISSION_ID.NEO)).status], [byPersona('newbie'), 'open']);
    const lena = await submission(SUBMISSION_ID.LENA);
    assert.deepEqual([lena.userId, lena.status], [byPersona('raider'), 'rejected']);
    assert.ok(lena.reason.length > 0);

    // Recorded for the account purge; switched on like the mock default for official plugins
    const state = (await getDoc(doc(db, 'pluginState', 'event-submissions'))).data();
    assert.deepEqual(state.collections, ['submissions']);
    assert.equal(state.enabled, true);
});

test('resetAndSeed keeps the other plugin state fields and does not record a collection twice', async () => {
    const ref = doc(db, 'pluginState', 'event-submissions');
    await setDoc(ref, { enabled: false, confirmedVersion: '1.0.0', collections: ['notes', 'submissions'] });
    await resetAndSeed();
    assert.deepEqual((await getDoc(ref)).data(), { enabled: false, confirmedVersion: '1.0.0', collections: ['notes', 'submissions'] });
});

test('seedIfEmpty does not seed twice', async () => {
    assert.equal(await seedIfEmpty(), null);
    assert.equal(await countDocs('events'), EXPECTED_COUNTS.events);
    assert.equal(await countDocs('registrations'), EXPECTED_COUNTS.registrations);
});

test('Spielersuche covers active, planned, full and highlighted rounds without tying up persona hosts', async () => {
    const now = new Date();
    await resetAndSeed(now);
    const games = (await getDocs(collection(db, 'plugin:spielesuche:games'))).docs.map(d => ({ id: d.id, ...d.data() }));
    const seats = (await getDocs(collection(db, 'plugin:spielesuche:seats'))).docs;
    const players = game => seats.filter(d => d.data().gameId === game.id);
    const admin = PERSONAS.find(p => p.id === 'admin');
    assert.equal(games.filter(g => g.planned).length, 3);
    assert.equal(games.filter(g => !g.planned).length, 3);
    assert.ok(games.some(g => Date.parse(g.boostUntil) > now));
    assert.ok(games.some(g => players(g).length === g.size));
    assert.equal(new Set(games.map(g => g.host)).size, games.length);
    for (const game of games) {
        assert.equal(Date.parse(game.start) > now, game.planned);
        assert.ok(Date.parse(game.end) > Math.max(now, Date.parse(game.start)));
        assert.ok(!PERSONAS.some(p => p.userId === game.host));
        assert.ok(players(game).some(d => d.data().userId === game.host));
        assert.ok(players(game).length <= game.size);
        for (const seat of players(game)) assert.equal(seat.id, game.id + '_' + seat.data().userId);
    }
    const mine = games.filter(g => players(g).some(d => d.data().userId === admin.userId));
    assert.deepEqual(mine.map(g => g.planned).sort(), [false, true]);
});

test('the seed covers the scenarios of the spec', async () => {
    const now = new Date();

    assert.equal((await getEvent(EVENT_ID.FORM)).formFields.length, 5);
    assert.equal((await getEvent(EVENT_ID.FORM)).approvalMode, 'manual');
    assert.equal((await getEvent(EVENT_ID.BIG_FORM)).formFields.length, 7);
    assert.equal((await getEvent(EVENT_ID.ROLE)).accessMode, 'role-required');
    assert.equal((await getEvent(EVENT_ID.ARCHIVED)).status, 'archived');
    assert.equal((await getEvent(EVENT_ID.DRAFT)).status, 'draft');

    const running = await getEvent(EVENT_ID.RUNNING);
    assert.equal(running.checkinEnabled, true);
    assert.equal(running.checkinCode, CHECKIN_CODE);
    assert.ok(new Date(running.startDate) < now && new Date(running.endDate) > now);

    assert.ok(new Date((await getEvent(EVENT_ID.PAST)).endDate) < now);
    // Between its end and the automatic archive (W-01): over, but still active
    const ended = await getEvent(EVENT_ID.ENDED);
    assert.equal(ended.status, 'active');
    assert.ok(new Date(ended.endDate) < now && new Date(ended.endDate) > new Date(now.getTime() - 24 * 60 * 60 * 1000));
    assert.ok(new Date((await getEvent(EVENT_ID.OPEN)).startDate) > now);

    const series = await Promise.all(SERIES_EVENT_IDS.map(getEvent));
    assert.ok(series[0].seriesId && series.every(event => event.seriesId === series[0].seriesId));

    const registrations = (await getDocs(collection(db, 'registrations'))).docs.map(d => d.data());
    for (const status of ['accepted', 'pending', 'waitlisted', 'rejected']) {
        assert.ok(registrations.some(registration => registration.status === status), status);
    }
    assert.ok(registrations.some(registration => registration.source === 'discord'));
    assert.ok(registrations.some(registration => registration.guests.length > 0));
    assert.ok(registrations.some(registration => registration.pendingGuests.length > 0));
    assert.ok(registrations.some(registration => registration.checkedIn));

    // The member persona waits for a place and for an approval (overview markers)
    const member = PERSONAS.find(persona => persona.id === 'member');
    const ofMember = (eventId) => registrations.find(registration => registration.eventId === eventId && registration.userId === member.userId);
    assert.equal(ofMember(EVENT_ID.FULL).status, 'waitlisted');
    assert.equal(ofMember(EVENT_ID.FORM).status, 'pending');
});

test('every seeded event has a banner of dev/banners, the workshop a missing one', async () => {
    const events = (await getDocs(collection(db, 'events'))).docs.map(d => ({ id: d.id, ...d.data() }));
    assert.equal(events.length, EXPECTED_COUNTS.events);
    for (const event of events) {
        const match = event.bannerUrl.match(/^http:\/\/localhost:\d+\/dev-banners\/([a-z-]+\.svg)$/);
        assert.ok(match, `${event.id}: ${event.bannerUrl}`);
        const exists = fs.existsSync(path.join(__dirname, '..', 'dev', 'banners', match[1]));
        // The workshop's banner is missing on purpose: the overview shows its colour fallback
        assert.equal(exists, event.id !== EVENT_ID.BIG_FORM, event.id);
    }
});

test('the seed has an open poll for the raiders and a decided one', async () => {
    const open = (await getDoc(doc(db, 'polls', POLL_ID.OPEN))).data();
    assert.equal(open.status, 'open');
    assert.equal(open.options.length, 3);
    assert.ok(new Date(open.deadline) > new Date());
    const raider = PERSONAS.find(persona => persona.id === 'raider');
    assert.equal((await getDoc(doc(db, 'pollVotes', `${POLL_ID.OPEN}_${raider.userId}`))).exists(), false);

    const decided = (await getDoc(doc(db, 'polls', POLL_ID.DECIDED))).data();
    assert.deepEqual([decided.status, decided.eventId], ['decided', EVENT_ID.ARCHIVED]);
    assert.equal((await getEvent(EVENT_ID.ARCHIVED)).sourcePollId, POLL_ID.DECIDED);
});

test('the full event is exactly full', async () => {
    const full = await getEvent(EVENT_ID.FULL);
    const registrations = await registrationsOf(EVENT_ID.FULL);
    const occupied = registrations.filter(registration => ['accepted', 'pending'].includes(registration.status)).length;
    assert.equal(occupied, full.maxParticipants);
    assert.ok(registrations.some(registration => registration.status === 'waitlisted'));
});

test('the raid event has a line-up with a fallback role and a waitlist', async () => {
    const raid = await getEvent(EVENT_ID.ROLE);
    assert.deepEqual(raid.slots.map(slot => slot.id), ['tank', 'heal', 'dps']);
    assert.equal(raid.maxParticipants, 6);
    assert.equal(raid.allowGuests, false);

    const registrations = await registrationsOf(EVENT_ID.ROLE);
    assert.ok(registrations.some(r => r.status === 'accepted' && r.slotId !== r.preferredSlotId));
    assert.ok(registrations.some(r => r.status === 'waitlisted' && r.slotId === null && r.preferredSlotId === 'tank'));
    // „Vielleicht“ / Ersatzbank (B-17)
    assert.equal(raid.allowTentative, true);
    const bench = registrations.filter(r => r.status === 'tentative');
    assert.equal(bench.length, 1);
    assert.deepEqual([bench[0].slotId, bench[0].preferredSlotId, bench[0].tentativeAt], [null, 'heal', bench[0].createdAt]);
});

test('the raid event is announced with a ping line and has a discussion thread (B-05, B-14)', async () => {
    const { GUILD, ROLE_ID, CHANNEL_ID } = require('../dev/mockGuild');
    const raid = await getEvent(EVENT_ID.ROLE);
    assert.equal(raid.announcements.length, 1);
    assert.equal(raid.announcements[0].channelId, CHANNEL_ID.ANNOUNCEMENTS);
    assert.ok(raid.announcements[0].intro.startsWith(`<@&${ROLE_ID.RAID_TEAM}>`));
    assert.equal(raid.discordThread.guildId, GUILD.id);
    assert.match(raid.discordThread.threadId, /^\d{17,20}$/);
    // Every other event starts without a thread
    const open = await getEvent(EVENT_ID.OPEN);
    assert.ok(!open.discordThread);
});

test('the seed shows the profile a slot, a rejection and a cancelled event', async () => {
    const userIdOf = (personaId) => PERSONAS.find(persona => persona.id === personaId).userId;
    const registrations = (await getDocs(collection(db, 'registrations'))).docs.map(d => d.data());
    const find = (personaId, eventId) => registrations.find(r => r.eventId === eventId && r.userId === userIdOf(personaId));

    assert.deepEqual([find('admin', EVENT_ID.ROLE).status, find('admin', EVENT_ID.ROLE).slotId], ['accepted', 'dps']);
    assert.equal(find('member', EVENT_ID.BIG_FORM).status, 'rejected');

    const cancelled = await getEvent(EVENT_ID.CANCELLED);
    assert.equal(cancelled.status, 'cancelled');
    assert.ok(new Date(cancelled.endDate) < new Date());
    for (const personaId of ['raider', 'member']) assert.equal(find(personaId, EVENT_ID.CANCELLED).status, 'accepted', personaId);

    // Lena stays free to pick a raid role herself (browser tour)
    assert.equal(find('raider', EVENT_ID.ROLE), undefined);
});

test('the seed covers the /meine-events overview of the personas (B-04)', async () => {
    const { loadUpcomingRegistrations } = require('../bot/myEvents');
    const { getSlots, countSlotOccupancy, hasFreePlace } = require('../utils/slotService');
    const userIdOf = (personaId) => PERSONAS.find(persona => persona.id === personaId).userId;

    // Managing the guild does not qualify Mori for this raid. Check both the
    // current private panel and the slot options once the raid role is assigned.
    const { ROLE_ID } = require('../dev/mockGuild');
    const restricted = await loadUpcomingRegistrations(userIdOf('admin'));
    assert.ok(!restricted.some(item => item.registration.eventId === EVENT_ID.ROLE));
    const admin = await loadUpcomingRegistrations(userIdOf('admin'), [ROLE_ID.ADMIN, ROLE_ID.MEMBER, ROLE_ID.RAID_TEAM]);
    const raid = admin.find(item => item.registration.eventId === EVENT_ID.ROLE);
    assert.equal(raid.registration.slotId, 'dps');
    // "Slot wechseln" offers Heiler, Tank is full
    const raidRegistrations = (await getDocs(collection(db, 'registrations'))).docs.map(d => d.data())
        .filter(registration => registration.eventId === EVENT_ID.ROLE);
    const slots = getSlots(raid.event);
    const occupancy = countSlotOccupancy(slots, raidRegistrations);
    const free = slots.filter(slot => slot.id !== 'dps' && hasFreePlace(slot, occupancy)).map(slot => slot.name);
    assert.deepEqual(free, ['Heiler']);

    const member = await loadUpcomingRegistrations(userIdOf('member'));
    const statuses = member.map(item => item.entry.status);
    for (const status of ['pending', 'waitlisted', 'rejected']) assert.ok(statuses.includes(status), status);
    assert.ok(member.find(item => item.entry.status === 'waitlisted').entry.waitlistPosition);
});

test('the newcomer persona has no profile yet', async () => {
    const newcomer = PERSONAS.find(persona => persona.isNewcomer);
    assert.equal((await getDoc(doc(db, 'users', newcomer.userId))).exists(), false);
    for (const persona of PERSONAS.filter(p => !p.isNewcomer)) {
        assert.equal((await getDoc(doc(db, 'users', persona.userId))).exists(), true, persona.id);
    }
});

test('resetAndSeed removes own changes and restores the seed', async () => {
    await setDoc(doc(db, 'siteMedia', 'test'), { alt: 'Logo' });
    await setDoc(doc(db, 'siteMediaFiles', 'test'), { data: 'test' });
    await setDoc(doc(db, 'sitePages', 'draft'), { revision: 1 });
    await setDoc(doc(db, 'siteHistory', '2'), { revision: 2 });
    await setDoc(doc(db, 'notifications', 'my-notification'), { userId: '1', deletedAt: new Date().toISOString() });
    await setDoc(doc(db, 'permissionRoles', 'config'), { roles: [{ discordRoleIds: ['editor'], permissions: ['news.edit'] }] });
    await setDoc(doc(db, 'events', 'my-own-event'), { title: 'Eigenes Event', status: 'active' });
    await setDoc(doc(db, 'events', EVENT_ID.OPEN), { title: 'Überschrieben' });
    await setDoc(doc(db, 'plugin:event-submissions:submissions', 'my-own-submission'), { userId: '1', title: 'Eigene Idee' });

    assert.deepEqual(await resetAndSeed(), EXPECTED_COUNTS);

    assert.equal((await getDoc(doc(db, 'events', 'my-own-event'))).exists(), false);
    assert.equal(await countDocs('notifications'), 0);
    assert.equal((await getDoc(doc(db, 'permissionRoles', 'config'))).exists(), false);
    assert.equal(await countDocs('siteMedia'), 0);
    assert.equal(await countDocs('siteMediaFiles'), 0);
    assert.equal(await countDocs('sitePages'), 0);
    assert.equal(await countDocs('siteHistory'), 0);
    assert.equal((await getEvent(EVENT_ID.OPEN)).title, 'Community-Spieleabend');
    assert.equal(await countDocs('events'), EXPECTED_COUNTS.events);
    assert.equal((await getDoc(doc(db, 'devMeta', 'seed'))).exists(), true);
    assert.equal(await countDocs('plugin:event-submissions:submissions'), EXPECTED_COUNTS['plugin:event-submissions:submissions']);
});

test('an older dev database gets Spielersuche once and keeps its edits and plugin settings', async () => {
    const marker = doc(db, 'devMeta', 'seed');
    const state = doc(db, 'pluginState', 'spielesuche');
    const manual = doc(db, 'plugin:spielesuche:games', 'manual');
    const seededAt = '2025-01-01T10:00:00.000Z';
    await setDoc(marker, { seededAt });
    await setDoc(state, { enabled: false, collections: ['profiles'] });
    for (const name of ['games', 'seats']) {
        for (const item of (await getDocs(collection(db, 'plugin:spielesuche:' + name))).docs) await deleteDoc(item.ref);
    }
    await setDoc(manual, { game: 'Eigene Runde' });
    await seedIfEmpty();
    assert.equal((await getDoc(marker)).data().seededAt, seededAt);
    assert.deepEqual((await getDoc(manual)).data(), { game: 'Eigene Runde' });
    assert.deepEqual((await getDoc(state)).data(), {
        enabled: false, collections: ['profiles', 'games', 'seats', 'stats', 'votes', 'history', 'reports', 'bans']
    });
    assert.equal(await countDocs('plugin:spielesuche:games'), 7);
    assert.equal(await countDocs('plugin:spielesuche:seats'), 17);
    const seat = (await getDocs(collection(db, 'plugin:spielesuche:seats'))).docs[0];
    await deleteDoc(seat.ref);
    assert.equal(await seedIfEmpty(), null);
    assert.equal((await getDoc(seat.ref)).exists(), false);
});

test('the mock ranking backfill preserves existing statistics and runs once', async () => {
    const marker = doc(db, 'devMeta', 'seed');
    await setDoc(marker, { seededAt: '2025-01-01', spielesucheSeededAt: '2025-01-01' });
    const stats = (await getDocs(collection(db, 'plugin:spielesuche:stats'))).docs;
    await setDoc(stats[0].ref, { hosted: 42 });
    await deleteDoc(stats[1].ref);
    await seedIfEmpty();
    assert.equal((await getDoc(stats[0].ref)).data().hosted, 42);
    assert.ok((await getDoc(stats[1].ref)).exists());
    await deleteDoc(stats[1].ref);
    await seedIfEmpty();
    assert.ok(!(await getDoc(stats[1].ref)).exists());
});

test('the seed refuses to run outside the dev mock mode', () => {
    const result = runNode(`require(${repoPath('dev/seed')})`, { SQLITE_PATH: path.join(tmpDir, 'real.sqlite') });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /nur im Dev-Mock-Modus/);
});

test('the seed refuses to touch PostgreSQL', () => {
    // firebaseAdmin.js is loaded before the mock mode -> it picks PostgreSQL (connects lazily, so no server needed)
    const result = runNode(`
        require(${repoPath('firebaseAdmin')});
        process.env.DEV_MOCK = 'true';
        require(${repoPath('dev/seed')});
    `, { DATABASE_URL: 'postgres://dems:x@127.0.0.1:1/dems' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /nur die lokale SQLite-Datenbank befüllen, nicht PostgreSQL/);
});

test('dev reset clears dependent 4.0 records while preserving settings, sessions and unrelated plugins', async () => {
    const names = ['eventLibraries', 'eventTeams', 'eventReports', 'notificationOutbox', 'pushDevices', 'pushQueue',
        'discordDeliveries', 'discordDigestSettings', 'discordGroups', 'discordGroupSetup',
        'plugin:birthdays:days', 'plugin:spielesuche:catalog'];
    const keep = ['sessions', 'pluginSettings', 'plugin:custom-data:days'];
    const state = doc(db, 'pluginState', 'birthdays');
    const config = { enabled: false, collections: ['days'] };
    await setDoc(state, config);
    for (const name of names.concat(keep)) await setDoc(doc(db, name, 'old-row'), { value: 'sample' });
    await resetAndSeed();
    for (const name of names) assert.equal((await getDoc(doc(db, name, 'old-row'))).exists(), false, name);
    for (const name of keep) assert.equal((await getDoc(doc(db, name, 'old-row'))).exists(), true, name);
    assert.deepEqual((await getDoc(state)).data(), config);
});
