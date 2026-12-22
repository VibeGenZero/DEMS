const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildEventLibrary, updateLibrary, RECENT_LIMIT } = require('../utils/eventLibrary');
const now = new Date('2029-01-01');
const event = (id, fields = {}) => ({ id, title: 'Runde', category: 'Schach', startDate: '2030-01-01T10:00:00Z', status: 'active', ...fields });

test('hidden events disappear even from saved and recent lists, only public fields remain', () => {
    const events = [event('a', { checkinCode: 'a', formAnswers: ['x'] }), event('b', { status: 'cancelled' }),
        event('c', { status: 'draft' }), event('d', { accessMode: 'role-required', requiredRoles: ['admin'] }),
        event('e', { startDate: '2019-01-01' }), event('f', { status: 'archived' }),
        event('g', { private: true }), event('h', { visibility: 'private' }), event('i', { hidden: true }),
        event('j', { isPrivate: true })];
    const ids = events.map(e => e.id);
    const data = buildEventLibrary({ events, library: { favorites: ids, recent: ids }, user: { roles: [] }, now });
    for (const list of [data.favorites, data.recent, data.recommendations]) assert.deepEqual(list.map(row => row.id), ['a']);
    assert.doesNotMatch(JSON.stringify(data), /checkinCode|formAnswers/);
    const removed = updateLibrary({ favorites: ids }, 'favorites', 'a', false);
    assert.deepEqual(updateLibrary(removed, 'favorites', 'a', false), removed);
    assert.deepEqual(buildEventLibrary({ events, library: removed, user: {}, now }).favorites, []);
});

test('explanations and stable relevance ranking use shared interests, then date and id, with chronological fallback', () => {
    const events = [event('b'), event('z', { category: 'Sport', startDate: '2029-06-01' }), event('a'), event('x', { title: 'Blitz' }), event('a')];
    const base = { events, user: { roles: [] }, now };
    const result = buildEventLibrary({ ...base, interests: ['Schach', 'Blitz'] });
    assert.deepEqual(result.recommendations.map(e => e.id), ['x', 'a', 'b', 'z']);
    assert.match(result.recommendations[0].reason, /Schach/);
    assert.deepEqual(buildEventLibrary({ ...base, sourceId: 'b' }).recommendations.map(e => e.id), ['z', 'a', 'x']);
    const similar = buildEventLibrary({ ...base, sourceId: 'b', interests: ['Wandern'] }).recommendations;
    assert.equal(similar[0].id, 'a');
    assert.match(similar[0].reason, /Kategorie/);
});

test('recent list is bounded, deduplicated and clearing it is idempotent', () => {
    let list = { favorites: ['m'] };
    for (let i = 0; i < RECENT_LIMIT + 10; i++) list = updateLibrary(list, 'recent', String(i), true);
    for (let i = 0; i < 2; i++) list = updateLibrary(list, 'recent', '20', true);
    assert.equal(list.recent[0], '20');
    assert.equal(new Set(list.recent).size, RECENT_LIMIT);
    list = updateLibrary(list, 'recent', null, false);
    assert.deepEqual(list, { favorites: ['m'], recent: [] });
    assert.deepEqual(updateLibrary(list, 'recent', null, false), list);
});
