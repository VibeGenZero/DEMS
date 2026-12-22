const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');

process.env.SQLITE_PATH = path.join(createTempDir('community-profile'), 'test.sqlite');
delete process.env.DATABASE_URL;
delete process.env.PGHOST;
const { db, doc, setDoc } = require('../firebaseAdmin');
const { memberInterests, memberCard, profileFields, profileInput } = require('../utils/communityProfile');

test('only matching directory cards count towards pagination, ordered by display name', () => {
    const { filterMembers } = require('../utils/memberDirectory');
    const cards = Array.from({ length: 60 }, (_, i) => ({
        publicId: String(i), displayName: 'M' + (100 - i), platforms: i % 2 ? ['PC'] : ['Konsole']
    }));
    const first = filterMembers(cards, { platform: 'pc' });
    assert.equal(first.members.length, 24);
    assert.equal(first.hasMore, true);
    assert.equal(first.members[0].displayName, 'M41');
    assert.equal(filterMembers(cards, { platform: 'pc', page: '2' }).members.length, 6);
});

test('only explicit grants expose interests to recommendation tools', async () => {
    const ref = doc(db, 'memberProfiles', 'u');
    const interests = ['Rollenspiele'];
    assert.deepEqual(await memberInterests('u'), []);
    await setDoc(ref, { interests });
    assert.deepEqual(await memberInterests('u'), []);
    await setDoc(ref, { interests, visibility: { interests: 'members' } });
    assert.deepEqual(await memberInterests('u'), interests);
    await setDoc(ref, { interests, visibility: { interests: 'private' } });
    assert.deepEqual(await memberInterests('u'), []);
});

test('member cards exclude private names, grants, gaming IDs, statistics and missing media by default', async () => {
    const profile = profileFields({
        description: 'Versteckt', games: ['Geheim'], interests: ['Taktik'], visibility: { interests: 'members' },
        platforms: ['PC'], playTimes: 'Abends', badgeIds: ['newcomer'], bannerId: 'private', gamertags: 'private'
    });
    const data = await memberCard('u', { username: 'secret', displayName: 'Lena', avatar: '', stats: {} }, profile);
    assert.deepEqual(data, { displayName: 'Lena', avatar: '', interests: ['Taktik'] });
});

test('editing one field cannot clear existing settings or forge a plugin identifier', () => {
    const before = profileFields({ description: 'Alt', games: ['Pong'], visibility: { games: 'members' } });
    const next = profileInput(before, { description: '  Neu  ', visibility: { playTimes: 'members' } });
    assert.equal(next.description, 'Neu');
    assert.equal(next.visibility.games, 'members');
    assert.deepEqual(next.games, ['Pong']);
    assert.throws(() => profileInput(before, { gamertags: 'abc' }), { status: 400 });
    assert.throws(() => profileInput(before, { visibility: { stats: 'members' } }), { status: 400 });
    assert.throws(() => profileInput(before, { interests: ['a'.repeat(49)] }), { status: 400 });
});
