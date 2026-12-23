const { test } = require('node:test');
const assert = require('node:assert/strict');
const { officialPlugin } = require('./officialPluginHelper');
const { register } = require('../plugins/spielesuche/server');

const zone = 'Europe/Berlin';
const alice = { id: 'alice' }, bob = { id: 'bob' };
function setup(contacts = []) {
    const app = officialPlugin(register, {
        calendar: require('../plugin-sdk/calendar'),
        members: { get: async id => ({ id, name: id.toUpperCase() }), contacts: async () => contacts }
    });
    const play = (user, action, body = {}) => app.request('post', '/play', user, { ...body, action });
    const board = (user = alice) => app.request('get', '/board', user);
    return { ...app, play, board };
}

test('an incomplete saved series cannot break the board or Discord sync for other hosts', async () => {
    const { play, board, restart, groups, data } = setup();
    await play(bob, 'create', { game: 'Portal' });
    for (const dates of [[], null, [null]]) {
        await data.set('series', alice.id, { userId: alice.id, round: { game: 'Portal' }, dates });
        restart();
        const result = await board();
        assert.equal(result.series, null);
        assert.equal(result.games.length, 1);
        assert.equal((await groups()).length, 1);
        assert.ok(await data.get('series', alice.id), 'preserve imported data');
    }
});

test('creating and joining still work with old stats missing the recent game list', async () => {
    const { play, board, data } = setup();
    for (const user of [alice, bob]) await data.set('stats', user.id, { userId: user.id, hosted: 3, joined: 2 });
    await play(alice, 'create', { game: 'Portal' });
    const [{ id }] = (await board()).games;
    await play(bob, 'join', { id });
    assert.equal((await data.get('stats', alice.id)).hosted, 4);
    assert.equal((await data.get('stats', bob.id)).joined, 3);
    assert.deepEqual((await data.get('stats', bob.id)).recent, [id]);
});

test('a weekly game keeps its local hour, one roster, and skipped dates across restarts', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-03-19T10:00:00Z') });
    const { play, board, restart, groups } = setup();
    const series = { count: 4, localStart: '2027-03-21T20:00', zone };
    const create = start => play(alice, 'create', { game: 'Portal', series: start });
    await assert.rejects(create({ ...series, count: 42 }), /Termine/);
    await assert.rejects(create({ ...series, zone: 'falsch' }), /Zeitzone/);
    await assert.rejects(create({ ...series, localStart: '2027-03-21T02:30' }), /Zeitumstellung/);
    await create(series);
    const snapshot = await board();
    const dates = snapshot.series.dates;
    assert.equal(dates.length, 4);
    assert.deepEqual(dates.map(date => date.start.slice(11, 16)), ['19:00', '18:00', '18:00', '18:00']);
    assert.equal(snapshot.games[0].id, dates[0].id);
    assert.equal((await board(bob)).series, null);
    await assert.rejects(play(bob, 'skipDate', { id: dates[0].id }), /Termin/);
    await play(alice, 'skipDate', { id: dates[1].id });
    restart();
    await Promise.all([board(), board(), groups()]);
    assert.deepEqual((await board()).series.dates.map(row => row.id), [dates[0].id, dates[2].id, dates[3].id]);
    t.mock.timers.setTime(Date.parse('2027-03-23T12:00:00Z'));
    const next = await board();
    assert.deepEqual(next.games.map(row => row.id), [dates[2].id]);
    assert.equal(next.games[0].players.length, 1);
    restart();
    assert.deepEqual((await groups()).map(row => row.id), [dates[2].id]);
    await play(alice, 'skipDate', { id: dates[2].id });
    assert.equal((await board()).games[0].id, dates[3].id);
    await play(alice, 'stopSeries', { id: dates[3].id });
    restart();
    assert.equal((await board()).series, null);
    assert.deepEqual(await groups(), []);
});

test('ending a series leaves an ongoing game playable, without recreating it after closure', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-10-30T12:00:00Z') });
    const { play, board, restart } = setup();
    await play(alice, 'create', { game: 'Portal', series: { count: 2, localStart: '2027-10-30T20:00', zone } });
    const { dates } = (await board()).series;
    assert.deepEqual(dates.map(date => date.start.slice(11, 16)), ['18:00', '19:00']);
    t.mock.timers.setTime(Date.parse('2027-10-30T18:05:00Z'));
    const { id } = dates[0];
    await assert.rejects(play(alice, 'skipDate', { id }), /bereits/);
    await play(alice, 'stopSeries', { id });
    await play(bob, 'join', { id });
    await play(alice, 'close', { id });
    restart();
    assert.equal((await board()).games.length, 0);
});

const availability = { zone, games: ['Portal'], platforms: ['PC'], languages: ['Deutsch'],
    windows: [{ day: 7, from: '23:30', to: '02:00' }] };

test('an unplayed future round closed by its host has no event source or completed activity', async () => {
    const { play, board, data } = setup();
    await play(alice, 'create', { game: 'Karten', start: new Date(Date.now() + 86400000).toISOString() });
    const { id } = (await board()).games[0];
    await play(alice, 'close', { id });
    assert.equal(await data.get('eventSources', id), null);
    assert.equal(await data.get('metrics', id), null);
});

test('weekly windows reject overlaps at midnight and the week boundary and accept adjacency', async () => {
    const { play, board } = setup();
    const save = windows => play(alice, 'saveProfile', { availability: { ...availability, windows } });
    for (const invalid of [{ day: 1, from: '01:59', to: '02:10' }, { day: 7, from: '22:10', to: '23:31' },
        { day: 8, from: '02:00', to: '03:00' }, { day: 1, from: '15:00', to: '15:00' }, { day: 1, from: '22:00', to: '24:00' }]) {
        await assert.rejects(save([...availability.windows, invalid]), /Zeitfenster/);
    }
    assert.equal((await board()).availability, null);
    const valid = [...availability.windows, { day: 1, from: '02:00', to: '04:00' }];
    await save(valid);
    assert.deepEqual((await board()).availability.windows, valid);
});

test('suggestions require mutual consent, live contacts and actual common times without sending invitations', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-03T08:00:00Z') });
    const contacts = [];
    const { play, board, messages, notices } = setup(contacts);
    const save = (user, value) => play(user, 'saveProfile', { availability: value });
    await save(alice, availability);
    const other = { ...availability, zone: 'America/New_York', windows: [{ day: 7, from: '18:00', to: '20:00' }] };
    await save(bob, other);
    const suggestions = async () => (await board()).suggestions;
    assert.deepEqual(await suggestions(), []);
    contacts.push('bob');
    const matched = [{ name: 'BOB', game: 'Portal', platform: 'PC', language: 'Deutsch' }];
    assert.deepEqual(await suggestions(), matched);
    for (const mismatch of [{ games: ['Rust'] }, { platforms: ['PS5'] }, { languages: ['Englisch'] },
        { windows: [{ day: 7, from: '11:00', to: '14:00' }] }]) {
        await save(bob, { ...other, ...mismatch });
        assert.deepEqual(await suggestions(), []);
    }
    await save(bob, other);
    contacts.splice(0);
    assert.deepEqual(await suggestions(), []);
    contacts.push('bob');
    await save(bob, null);
    assert.deepEqual(await suggestions(), []);
    assert.deepEqual(messages, []);
    assert.deepEqual(notices, []);
});
