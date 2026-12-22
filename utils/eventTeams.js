const { toParticipations } = require('./participations');

class AssignmentError extends Error {}

function teamRoster(rows, slots = []) {
    const names = new Map(slots.map(slot => [slot.id, slot.name]));
    return toParticipations(rows).filter(row => row.status === 'accepted').map(row => ({
        id: row.id, name: row.userName && row.userName !== row.userId ? row.userName : row.asGuest ? 'Gast' : 'Mitglied',
        guest: row.asGuest, slotId: row.slotId || '', slotName: names.get(row.slotId) || ''
    })).sort((a, b) => a.id.localeCompare(b.id));
}

function shuffle(items, random) {
    for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
}

function allocateTeams(people, input, random = Math.random) {
    const { teams, mode, fixed = [] } = input;
    if (!Array.isArray(teams) || teams.length < 1 || teams.length > 32 || !Array.isArray(fixed)
        || !['balanced', 'random', 'manual'].includes(mode)
        || Object.keys(input).some(key => !['teams', 'mode', 'fixed'].includes(key))) {
        throw new AssignmentError('Wähle zwischen 1 und 32 Teams und eine gültige Einteilung.');
    }
    const names = new Set();
    const groups = teams.map(team => {
        if (typeof team?.name !== 'string' || !team.name.trim() || team.name.length > 60 || names.has(team.name.trim().toLowerCase())
            || !Number.isInteger(team.capacity) || team.capacity < 0 || team.capacity > 10000
            || Object.keys(team).some(key => !['name', 'capacity'].includes(key))) {
            throw new AssignmentError('Vergib eindeutige Teamnamen und eine gültige Kapazität.');
        }
        names.add(team.name.trim().toLowerCase());
        return { name: team.name.trim(), capacity: team.capacity, members: [], counts: new Map() };
    });
    const room = group => group.capacity === 0 || group.members.length < group.capacity;
    const peopleById = new Map(people.map(person => [person.id, person]));
    if (peopleById.size !== people.length) throw new AssignmentError('Doppelte Teilnahme in der Liste.');
    function assign(person, group) {
        group.members.push(person.id);
        group.counts.set(person.slotId, (group.counts.get(person.slotId) || 0) + 1);
        peopleById.delete(person.id);
    }
    for (const pin of fixed) {
        const group = Number.isInteger(pin?.team) && groups[pin.team];
        if (!group || !room(group) || !peopleById.has(pin.id) || Object.keys(pin).some(key => !['id', 'team'].includes(key))) {
            throw new AssignmentError('Prüfe feste Zuordnungen, Zusagen und freie Plätze.');
        }
        assign(peopleById.get(pin.id), group);
    }
    if (mode !== 'manual') {
        const remaining = shuffle([...peopleById.values()], random);
        if (mode === 'balanced') remaining.sort((a, b) => a.slotId.localeCompare(b.slotId));
        for (const person of remaining) {
            const free = groups.filter(room);
            if (!free.length) break;
            if (mode === 'balanced') {
                const count = team => team.counts.get(person.slotId) || 0;
                free.sort((a, b) => a.members.length - b.members.length || count(a) - count(b));
            } else {
                shuffle(free, random);
            }
            assign(person, free[0]);
        }
    }
    return {
        teams: groups.map(({ name, capacity, members }) => ({ name, capacity, members })),
        unassigned: [...peopleById.keys()]
    };
}

module.exports = { teamRoster, allocateTeams, AssignmentError };
