const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');

const upcoming = '/api/events?upcoming=1&limit=100';
const calendar = '/api/events?limit=500';
const now = new Date('2027-01-25T10:00:00Z');
const startDate = '2027-01-26T14:00:00Z';
const member = { id: 'm', isAdmin: false };

test('available seats exclude full, closed and expired dates, but include empty and unlimited events', async () => {
    const { app } = await loadFrontendApp({});
    const events = [
        { id: 'full', startDate, maxParticipants: 3, places: { taken: 3 } },
        { id: 'empty', startDate, maxParticipants: 4, currentParticipants: 0 },
        { id: 'unlimited', startDate, maxParticipants: 0, currentParticipants: 40 },
        { id: 'closed', startDate, registrationDeadline: now.toISOString() },
        { id: 'past', startDate: '2027-01-20T08:00:00Z' }
    ];
    assert.deepEqual([...app.filterEvents(events, { free: true }, now)].map(e => e.id), ['empty', 'unlimited']);
});

test('date, category and own registration apply to each occurrence of a series', async () => {
    const { app } = await loadFrontendApp({});
    const series = { id: 'a', title: 'Training', category: 'Fitness', seriesDates: [
        { id: 'a', startDate, myStatus: null },
        { id: 'b', startDate, myStatus: 'accepted' },
        { id: 'c', startDate: '2027-01-27T14:00:00Z', myStatus: 'pending' }
    ] };
    const filtered = app.filterEvents([series], { mine: true, category: 'Fitness', from: '2027-01-26', to: '2027-01-26' }, now);
    assert.deepEqual([...filtered].map(e => e.id), ['b']);
    assert.deepEqual([...app.calendarEntries(filtered)].map(e => e.id), ['b']);
    assert.equal(series.seriesDates.length, 3);
});

test('filter ranges include overnight dates until midnight and count each series once per category', async () => {
    const { app } = await loadFrontendApp({});
    const series = { id: 'a', category: 'Training', seriesDates: [
        { id: 'a', category: 'Training', startDate: '2027-03-27T22:00Z', endDate: '2027-03-27T23:00Z' },
        { id: 'b', category: 'Spiel', startDate: '2027-03-27T22:00Z', endDate: '2027-03-28T01:30Z' },
        { id: 'c', category: 'Spiel', startDate: '2027-03-28T22:00Z' }
    ] };
    const range = { from: '2027-03-28', to: '2027-03-28' };
    const result = app.matchingEvents([series], range, now, 'Europe/Berlin');
    assert.deepEqual([...app.calendarEntries(result)].map(row => row.id), ['b']);
    assert.deepEqual([...app.categoryCounts([series])].map(row => [row.name, row.count]), [['Spiel', 1], ['Training', 1]]);
});

test('named filters and compact view survive reload, cannot leak to a second account and tolerate bad storage', async () => {
    const routes = { [upcoming]: { data: [{ id: 'game', title: 'Puzzle' }, { id: 'other', title: 'Raid' }] } };
    const first = await loadFrontendApp(routes);
    first.state.currentUser = member;
    await first.app.showEventsSection();
    first.element('events-search').value = 'Puzzle';
    first.element('event-filter-name').value = '<Admin>';
    await first.app.runAction('saveEventFilter', {});
    await first.app.switchView('list');
    const key = 'dems_event_filters_m';
    const saved = first.localStorage.getItem(key);
    assert.ok(saved);
    const second = await loadFrontendApp(routes, { storage: { [key]: saved } });
    second.state.currentUser = member;
    await second.app.showEventsSection();
    assert.equal(second.element('view-list-btn').getAttribute('aria-pressed'), 'true');
    assert.match(second.element('event-filter-saved').innerHTML, /&lt;Admin&gt;/);
    assert.doesNotMatch(second.element('events-grid').innerHTML, /event\/other/);
    await second.app.resetEventFilters();
    assert.match(second.element('events-grid').innerHTML, /event\/other/);
    second.state.currentUser = { id: 'other' };
    await second.app.showEventsSection();
    assert.equal(second.element('view-grid-btn').getAttribute('aria-pressed'), 'true');
    assert.doesNotMatch(second.element('event-filter-saved').innerHTML, /Admin/);
    const prefs = JSON.parse(saved);
    for (const storage of ['throws', { [key]: '{' }, { [key]: '{"view":"unexpected","saved":[null]}' },
        { [key]: JSON.stringify({ ...prefs, selected: 'unknown' }) },
        { [key]: JSON.stringify({ ...prefs, saved: [...prefs.saved, ...prefs.saved] }) }]) {
        const session = await loadFrontendApp(routes, { storage });
        session.state.currentUser = member;
        await session.app.showEventsSection();
        assert.equal(session.element('view-grid-btn').getAttribute('aria-pressed'), 'true');
        assert.match(session.element('events-grid').innerHTML, /event\/other/);
    }
});

test('filters and a refreshed registration use the same event ids in every view', async () => {
    const date = new Date();
    date.setDate(15);
    const data = ['free', 'full'].map((id, i) => ({ id, title: id, startDate: date.toISOString(), maxParticipants: 1, currentParticipants: i }));
    const { app, state, element } = await loadFrontendApp({ [upcoming]: () => ({ data }), [calendar]: () => ({ data }) });
    state.currentUser = member;
    await app.showEventsSection();
    element('events-mine').checked = true;
    data[0].myStatus = 'accepted';
    await app.showEventsSection();
    for (const view of ['grid', 'list', 'calendar']) {
        await app.switchView(view);
        const html = element(view === 'calendar' ? 'events-calendar' : 'events-grid').innerHTML;
        assert.match(html, /event\/free/);
        assert.doesNotMatch(html, /event\/full/);
    }
});
