const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildDashboard } = require('../utils/dashboard');

const NOW = new Date('2026-03-26T12:00:00.000Z');
const at = (hours) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();
const event = (title, fields = {}) => ({ title, status: 'active', startDate: at(24), ...fields });
const place = (eventId, fields = {}) => ({ eventId, userId: 'member', status: 'accepted', ...fields });

function dashboard(events, fields = {}) {
    return buildDashboard({
        now: NOW, timeZone: 'Europe/Berlin', user: { id: 'member' },
        eventsById: new Map(Object.entries(events)), participations: Object.keys(events).map(id => place(id)),
        ...fields
    });
}

test('only the member’s own places and offers appear, and an offer expires at its exact deadline', () => {
    const events = {
        first: event('Turnier', { checkinCode: '123456', aiNotes: 'Privat' }),
        second: event('Training'),
        bench: event('Workshop')
    };
    const participations = [
        place('first', { userName: 'Tom', formAnswers: { Name: 'Tom' } }),
        place('second', { userId: 'other' }),
        place('bench', { status: 'offered', offer: { expiresAt: NOW.toISOString() } })
    ];
    const before = dashboard(events, { participations, now: new Date(NOW.getTime() - 1) });
    const first = { id: 'first', type: 'event', title: 'Turnier', startDate: at(24), endDate: at(26) };
    assert.deepEqual(before, {
        nextEvent: first,
        week: [first],
        tasks: [{ id: 'bench', type: 'offer', title: 'Workshop', deadline: NOW.toISOString() }]
    });
    assert.deepEqual(dashboard(events, { participations }).tasks, []);
    const other = dashboard(events, { participations, user: { id: 'other' }, now: new Date(NOW.getTime() - 1) });
    assert.equal(other.nextEvent.id, 'second');
    assert.deepEqual(other.week.map(item => item.id), ['second']);
    assert.deepEqual(other.tasks, []);
});

test('active confirmed places, including guests and ongoing events, come first by start and appear only once', () => {
    const events = {
        later: event('Später', { startDate: at(48) }),
        first: event('Früher'),
        live: event('Läuft', { startDate: at(-14), endDate: at(1) }),
        ended: event('Vorbei', { startDate: at(-4) }),
        draft: event('Entwurf', { status: 'draft' }),
        cancelled: event('Abgesagt', { status: 'cancelled' }),
        archived: event('Archiv', { status: 'archived' }),
        broken: event('Unbekannt', { startDate: 'invalid' })
    };
    const participations = [
        ...Object.keys(events).map(id => place(id, { asGuest: id === 'live', hostUserName: 'Privat' })),
        place('first'), place('gone')
    ];
    const { nextEvent, week } = dashboard(events, { participations });
    assert.deepEqual(week.map(item => item.id), ['live', 'first', 'later']);
    assert.deepEqual(nextEvent, week[0]);
    assert.equal('hostUserName' in nextEvent, false);
    assert.equal(dashboard(events, { now: new Date(at(2)) }).nextEvent.id, 'first');
    assert.deepEqual(dashboard({}), { nextEvent: null, week: [], tasks: [] });
});

test('the week ends at local midnight after seven calendar days, including the spring clock change', () => {
    const events = {
        today: event('Mittwoch', { startDate: '2026-04-01T23:59:59+02:00' }),
        later: event('Donnerstag', { startDate: '2026-04-02T00:00:00+02:00' })
    };
    assert.deepEqual(dashboard(events).week.map(item => item.id), ['today']);
    assert.deepEqual(dashboard(events, { timeZone: 'UTC' }).week.map(item => item.id), ['today', 'later']);
    const nextWeek = dashboard({ later: events.later });
    assert.deepEqual(nextWeek.week, []);
    assert.equal(nextWeek.nextEvent.startDate, '2026-04-01T22:00:00.000Z');
});

test('offers, tentative confirmations and unanswered polls are unique and ordered by actual deadline', () => {
    const events = {
        maybe: event('Vielleicht', { registrationDeadline: at(6) }),
        bench: event('Ersatzbank'),
        offer: event('Nachrücken'),
        closed: event('Anmeldeschluss', { registrationDeadline: at(0) }),
        hidden: event('Entwurf', { status: 'draft' }),
        noOffer: event('Ohne Frist'),
        pending: event('Freigabe'),
        guest: event('Gast')
    };
    const offer = { status: 'offered', offer: { expiresAt: at(10) } };
    const maybe = { status: 'tentative' };
    const participations = [
        place('offer', offer), place('offer', offer), place('maybe', maybe), place('closed', maybe),
        place('bench', maybe), place('hidden', offer), place('noOffer', { status: 'offered' }),
        place('pending', { status: 'pending' }), place('guest', { ...offer, asGuest: true })
    ];
    const poll = (id, fields = {}) => ({ id, title: 'Abstimmung', status: 'open', deadline: at(8), ...fields });
    const polls = [
        poll('open', { deadline: '' }), poll('offer'), poll('offer'), poll('answered'),
        poll('restricted', { accessMode: 'role-required', requiredRoles: ['raid'] }),
        poll('expired', { deadline: at(0) }), poll('invalid', { deadline: 'oops' }), poll('closed', { status: 'closed' })
    ];
    const votes = [{ pollId: 'answered', userId: 'member' }, { pollId: 'offer', userId: 'other' }];
    const result = dashboard(events, { participations, polls, votes });
    assert.deepEqual(result, {
        nextEvent: null, week: [],
        tasks: [
            { id: 'maybe', type: 'confirm', title: 'Vielleicht', deadline: at(6) },
            { id: 'offer', type: 'poll', title: 'Abstimmung', deadline: at(8) },
            { id: 'offer', type: 'offer', title: 'Nachrücken', deadline: at(10) },
            { id: 'bench', type: 'confirm', title: 'Ersatzbank', deadline: at(26) },
            { id: 'open', type: 'poll', title: 'Abstimmung', deadline: null }
        ]
    });
});

test('hidden events never appear on home, role changes remove ineligible actions, confirmed seats stay readable', () => {
    const events = {
        old: event('Bisheriger Platz', { accessMode: 'role-required', requiredRoles: ['orga'] }),
        legacy: event('Intern', { visibility: 'private' }), hidden: event('Nur Entwurf', { hidden: true }),
        restricted: event('Nicht mehr zutreffend', { requirements: { allRoles: ['team', 'guest'], anyRoles: ['one', 'two'] } }),
        conditional: event('Rollenpflicht', { accessMode: 'role-required', requiredRoles: ['team'] })
    };
    const participations = [place('old'), place('legacy'), place('hidden'), place('restricted', { status: 'tentative' }),
        place('conditional', { status: 'offered', offer: { expiresAt: at(1) } })];
    const after = dashboard(events, { participations });
    assert.deepEqual(after.week.map(row => row.id), ['old']);
    assert.deepEqual(after.tasks, []);
    const before = dashboard(events, { participations, user: { id: 'member', roles: ['team', 'guest', 'two'] } });
    assert.deepEqual(before.tasks.map(row => row.id), ['conditional', 'restricted']);
});
