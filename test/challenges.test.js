const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./communityExtensionsFixture');
const plugin = require('../plugins/challenges/server');
const { toPluginEvent } = require('../plugin-sdk/hooks');

const input = {
    title: 'Gemeinsam aktiv', type: 'checkins', target: 2, notify: true, active: true,
    audience: 'community', start: '2025-01-10T12:00', end: '2025-01-13T12:00'
};
function attendance(id, time, eventId = 'event1') {
    return { id, userId: 'player-' + id, status: 'accepted', checkedIn: true, checkedInAt: time, eventId };
}

test('a private event cannot surface participant goals, contribute to public counters or trigger an announcement', async t => {
    t.mock.method(Date, 'now', () => Date.parse('2025-01-11T13:00Z'));
    const f = fixture(plugin, 'goalprivacy');
    const app = f.start();
    const source = { title: 'Interner Termin', status: 'active' };
    f.events.push(toPluginEvent('event1', source));
    f.registrations.push({ ...attendance('own', '2025-01-11T12:00Z'), userId: f.member.id });
    await app.call('post', '/goals', f.admin, { ...input, audience: 'participants', eventId: 'event1',
        title: source.title, notify: false });
    await app.call('post', '/goals', f.admin, input);
    const view = () => app.call('get', '/goals', f.member);
    assert.match(JSON.stringify(await view()), /Interner Termin/);
    f.registrations.push(attendance('other', '2025-01-11T12:30Z'));
    for (const flag of [{ private: true }, { isPrivate: true }, { hidden: true }, { visibility: 'private' }]) {
        f.events[0] = toPluginEvent('event1', { ...source, ...flag });
        await app.hooks['registration.checkedIn']({});
        const data = await view();
        assert.doesNotMatch(JSON.stringify(data), /Interner Termin/);
        assert.equal(data.goals[0].count, 0);
        assert.doesNotMatch(JSON.stringify(await app.dashboard({ userId: f.member.id })), /Interner Termin/);
        assert.equal(f.messages.length, 0);
        const admin = await app.call('get', '/goals', f.admin);
        assert.equal(admin.events[0].title, source.title);
        assert.equal(admin.goals.find(row => row.audience === 'community').count, 0);
    }
    f.events[0] = toPluginEvent('event1', source);
    assert.equal((await view()).goals.length, 2);
});
test('concurrent last check-ins, source replay, corrections and restart keep one milestone and one announcement', async t => {
    t.mock.method(Date, 'now', () => Date.parse('2025-01-11T13:00Z'));
    const f = fixture(plugin, 'goala');
    const app = f.start();
    assert.equal(await app.dashboard({ userId: f.member.id }), null);
    f.events.push({ id: 'event1', status: 'active' });
    const first = attendance('one', '2025-01-10T12:00:00Z');
    f.registrations.push(first, first, attendance('early', '2025-01-10T11:59:59Z'),
        attendance('late', '2025-01-13T12:00:00Z'), { ...first, id: 'pending', status: 'pending' });
    const { id } = await app.call('post', '/goals', f.admin, input);
    const list = async app => (await app.call('get', '/goals', f.member)).goals[0];
    assert.equal((await list(app)).count, 1);
    assert.equal(f.messages.length, 0);
    const second = attendance('two', '2025-01-11T12:00:00Z');
    const third = attendance('three', '2025-01-11T13:00:00Z');
    f.registrations.push(second, third);
    await Promise.all([second, third].map(registration => app.hooks['registration.checkedIn']({ registration })));
    assert.equal(f.messages.length, 1);
    const next = f.start();
    await next.hooks['registration.checkedIn']({ registration: third });
    assert.equal((await list(next)).count, 3);
    assert.match(JSON.stringify(await next.dashboard({ userId: f.member.id })), /3 von 2/);
    const stored = await f.data.get('goals', id);
    assert.ok(stored.reachedAt);
    assert.ok(stored.notifiedAt);
    second.checkedIn = third.checkedIn = false;
    await next.hooks['registration.corrected']({ registration: second });
    assert.equal((await list(next)).count, 1);
    third.checkedIn = true;
    await next.hooks['registration.checkedIn']({ registration: third });
    assert.equal(f.messages.length, 1);
    await next.call('put', '/goals/:id', f.admin, { active: false }, { id });
    assert.equal(await next.dashboard({ userId: f.member.id }), null);
    assert.equal(await list(next), undefined);
});
test('only accepted event participants can see a restricted goal, only confirmed attendances count, end is exclusive', async t => {
    const now = t.mock.method(Date, 'now', () => Date.parse('2025-01-13T11:59Z'));
    const f = fixture(plugin, 'goalb');
    const app = f.start();
    f.events.push({ id: 'event2', status: 'archived', endDate: '2025-01-13T11:58Z', checkinEnabled: true });
    f.registrations.push({ ...attendance('a', '2025-01-13T08:00Z', 'event2'), userId: f.member.id },
        { ...attendance('b', null, 'event2'), checkedIn: false }, attendance('c', '2025-01-13T08:00Z'));
    const restricted = { ...input, audience: 'participants', type: 'participations', eventId: 'event2', notify: false };
    await app.call('post', '/goals', f.admin, restricted);
    assert.deepEqual((await app.call('get', '/goals', f.other)).goals, []);
    assert.equal(await app.dashboard({ userId: f.other.id }), null);
    const { goals } = await app.call('get', '/goals', f.member);
    assert.equal(goals[0].count, 1);
    assert.doesNotMatch(JSON.stringify(goals), /player-|event2|"sam"/);
    now.mock.mockImplementation(() => Date.parse('2025-01-13T12:00Z'));
    assert.equal(await app.dashboard({ userId: f.member.id }), null);
    assert.equal((await app.call('get', '/goals', f.member)).goals[0].phase, 'ended');
    for (const patch of [{ target: 0 }, { target: 1.1 }, { start: input.end }, { start: 'x' }, { notify: true },
        { eventId: '-' }, { type: 'all' }, { active: 3 }]) {
        await assert.rejects(app.call('post', '/goals', f.admin, { ...restricted, ...patch }), { status: 400 });
    }
});
