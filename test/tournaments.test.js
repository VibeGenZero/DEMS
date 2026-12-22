const { test } = require('node:test');
const assert = require('node:assert/strict');
const { officialPlugin } = require('./officialPluginHelper');
const { register } = require('../plugins/tournaments/server');

const leader = { id: 'manager' };
const member = { id: 'member' };

function setup(count = 5) {
    const teams = Array.from({ length: count }, (_, n) => ({ id: 'team-' + n, name: 'Team ' + (n + 1) }));
    const events = {
        teams: async (user, eventId) => eventId && eventId !== 'e' ? [] : [{
            id: 'e', title: 'Turnier', manage: user.id === leader.id, teams: user.id === leader.id ? [...teams] : []
        }]
    };
    const app = officialPlugin(register, { events });
    const create = (ids = teams.map(row => row.id), user = leader) =>
        app.request('post', '/', user, { eventId: 'e', seeds: ids });
    const load = (user = leader) => app.request('get', '/', user);
    const play = (game, match, winner, confirm = false, user = leader) =>
        app.request('put', '/:id/results', user, { match, winner, confirm, revision: game.revision }, { id: 'e' });
    const publish = (game, user = leader) =>
        app.request('put', '/:id/publish', user, { revision: game.revision, published: true }, { id: 'e' });
    return { app, teams, create, load, play, publish };
}

const pending = game => game.rounds.flat().filter(match => match.a && match.b && !match.winner);

test('five seeds play exactly four matches without self-play, with stable byes and a single champion', async () => {
    const { create, play, app, load, publish, teams } = setup();
    let game = await create();
    assert.equal(game.rounds.length, 3);
    assert.equal(game.rounds[0].filter(match => match.bye).length, 3);
    assert.equal(game.rounds[0].filter(match => !match.bye).length, 1);
    assert.equal(pending(game)[0].a, teams[3].id);
    assert.equal(pending(game)[0].b, teams[4].id);
    teams[0].name = 'Renamed';
    app.restart();
    game = (await load()).tournaments[0];
    assert.equal(game.seeds[0].name, 'Team 1');
    assert.deepEqual(await load(member), { sources: [], tournaments: [] });
    let count = 0;
    while (!game.champion) {
        const match = pending(game)[0];
        assert.ok(match);
        assert.notEqual(match.a, match.b);
        game = await play(game, match.id, match.a);
        count++;
        assert.ok(count <= 4);
    }
    assert.equal(count, 4);
    assert.equal(game.champion, teams[0].id);
    assert.equal((await load(member)).tournaments.length, 0);
    await publish(game);
    const visible = (await load(member)).tournaments[0];
    assert.equal(visible.champion, game.champion);
    assert.equal(visible.manage, false);
    assert.equal(app.audit.length, 6);
});

test('results need current management rights, distinct confirmed teams and a fresh revision', async () => {
    const { create, play, publish, teams } = setup(3);
    const ids = teams.map(row => row.id);
    await assert.rejects(create(ids, member), /Berechtigung/);
    for (const invalid of [[], ids.slice(1), ['x', ...ids.slice(1)], [ids[1], ...ids.slice(1)]]) {
        await assert.rejects(create(invalid), /Setzliste/);
    }
    const game = await create(ids.reverse());
    assert.equal(game.seeds[0].id, ids[0]);
    await assert.rejects(create(), /bereits/);
    const match = pending(game)[0];
    await assert.rejects(play(game, match.id, match.a, false, member), /Berechtigung/);
    await assert.rejects(publish(game, member), /Berechtigung/);
    await assert.rejects(play(game, match.id, 'outsider'), /Begegnung/);
    await assert.rejects(play(game, game.rounds[1][0].id, match.a), /Begegnung/);
    const concurrent = await Promise.allSettled([play(game, match.id, match.a), play(game, match.id, match.b)]);
    assert.equal(concurrent.filter(row => row.status === 'fulfilled').length, 1);
    await assert.rejects(publish(game), /geändert/);
});

test('a corrected first result resets only its played descendants after confirmation, hiding the edited publication', async () => {
    const { create, play, load, publish } = setup();
    let game = await create();
    const first = pending(game)[0];
    game = await play(game, first.id, first.a);
    game = await play(game, first.id, first.b);
    assert.equal(game.rounds[1][0].b, first.b);
    while (!game.champion) {
        const match = pending(game)[0];
        game = await play(game, match.id, match.a);
    }
    game = await publish(game);
    const preview = await play(game, first.id, first.a);
    assert.deepEqual(preview.confirmReset, [game.rounds[1][0].id, game.rounds[2][0].id]);
    assert.ok((await load(member)).tournaments[0].champion);
    const fixed = await play(game, first.id, first.a, true);
    assert.equal(fixed.champion, null);
    assert.equal(fixed.rounds[1][1].winner, game.rounds[1][1].winner);
    assert.equal(fixed.rounds[1][0].winner, null);
    assert.equal(fixed.rounds[2][0].winner, null);
    assert.equal((await load(member)).tournaments.length, 0);
});
