const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');
const timeZone = 'Europe/Berlin';
const event = (id, from, to, myStatus = 'accepted') => ({ id, title: id, startDate: from, endDate: to, myStatus });

test('overlap excludes adjacent periods, the same event, pending requests and expired bookings', async () => {
    const { eventConflicts } = require('../utils/eventListing');
    const target = event('new', '2027-01-20T20:00:00Z', '2027-01-20T22:00:00Z');
    const events = [target, event('yes', '2027-01-20T21:00:00Z', '2027-01-20T23:00:00Z'),
        event('adjacent', '2027-01-20T22:00:00Z'), event('other', '2027-01-20T18:00:00Z'),
        event('maybe', '2027-01-20T21:00:00Z', null, 'pending')];
    assert.deepEqual([...eventConflicts(target, events)].map(e => e.id), ['yes']);
});

test('local Monday and overnight dates cross months and DST with no duplicate series entries', async () => {
    const { app } = await loadFrontendApp({});
    assert.deepEqual({ ...app.calendarRange('week', '2027-04-01') }, { from: '2027-03-29', to: '2027-04-04' });
    const date = event('overnight', '2027-03-27T22:00:00Z', '2027-03-28T01:30:00Z');
    const series = { ...date, seriesDates: [date, event('next', '2027-03-28T22:00:00Z')] };
    const filtered = app.entriesInRange([series, date], app.calendarRange('day', '2027-03-28'), timeZone);
    assert.deepEqual([...filtered].map(item => item.id), ['overnight']);
    assert.equal(app.eventDay(new Date(date.endDate), timeZone), '2027-03-28');
    assert.match(app.scheduleTime(date, timeZone), /23:00.*03:30/);
    assert.equal(app.eventDay(new Date('2027-03-28T22:00:00Z'), timeZone), '2027-03-29');
});

test('the calendar follows every page and reports partial results on a failed page', async () => {
    const url = '/api/events?limit=500';
    const routes = {
        [url]: { data: [event('first', new Date().toISOString())], meta: { totalPages: 3, total: 3, timeZone } },
        [url + '&page=2']: { data: [event('second', new Date().toISOString())] }
    };
    const { app, element, requests } = await loadFrontendApp(routes);
    await app.showCalendar();
    assert.equal(requests.length, 3);
    assert.match(element('events-calendar').innerHTML, /second/);
    assert.match(element('events-calendar').innerHTML, /unvollständig/);
});
