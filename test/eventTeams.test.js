const { test } = require('node:test');
const assert = require('node:assert/strict');
const { teamRoster, allocateTeams } = require('../utils/eventTeams');
const people = Array.from({ length: 10 }, (_, index) => ({ id: 'm' + index, slotId: 's' + (index % 3) }));
const teams = ['Blau', 'Rot', 'Gelb'].map(name => ({ name, capacity: 0 }));
const random = () => 0.25;
const sizes = draw => draw.teams.map(team => team.members.length);

test('size and slot balancing keep pinned attendees and distribute ten people once', () => {
    const fixed = [{ id: 'm3', team: 0 }];
    const input = { teams, mode: 'balanced', fixed };
    const plan = allocateTeams(people, input, random);
    assert.deepEqual(sizes(plan), [4, 3, 3]);
    assert.ok(plan.teams[0].members.includes('m3'));
    assert.equal(new Set(plan.teams.flatMap(item => item.members)).size, 10);
    for (const team of plan.teams) assert.equal(new Set(team.members.map(id => Number(id.slice(1)) % 3)).size, 3);
    assert.deepEqual(allocateTeams(people, input, random), plan);
});

test('manual leaves unassigned attendees, random respects capacities and the injected source', () => {
    const fixed = [{ id: 'm1', team: 1 }];
    const input = { teams: teams.map(team => ({ ...team, capacity: 2 })), mode: 'manual', fixed };
    assert.deepEqual(sizes(allocateTeams(people, input)), [0, 1, 0]);
    input.mode = 'random';
    const plan = allocateTeams(people, input, random);
    assert.equal(plan.unassigned.length, 4);
    assert.deepEqual(allocateTeams(people, input, random), plan);
    assert.notDeepEqual(allocateTeams(people, input, () => 0.99), plan);
});

test('the roster counts accepted participations and listed guests once', () => {
    const row = { id: 'host', userId: '1', userName: 'Ben', eventId: 'e', status: 'accepted', guests: ['2', '3'] };
    const roster = teamRoster([row, { ...row, guests: [], id: 'other', userId: '3' },
        { ...row, id: 'no', userId: '4', status: 'tentative' }, { ...row, id: 'no2', userId: '5', status: 'waitlisted' }]);
    assert.deepEqual(roster.map(entry => entry.id).sort(), ['host', 'host#2', 'other']);
    for (const invalid of [{ teams: [{ name: '' }] }, { teams: [...teams, teams[0]] },
        { fixed: [{ id: 'm3', team: 1 }, { id: 'm3', team: 0 }] }, { fixed: [{ id: 'missing', team: 1 }] },
        { teams: [{ name: 'Team', capacity: -1 }] }]) {
        assert.throws(() => allocateTeams(people, { teams, mode: 'balanced', ...invalid }));
    }
});
