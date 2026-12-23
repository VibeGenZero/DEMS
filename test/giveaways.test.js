const { test } = require('node:test');
const assert = require('node:assert/strict');
const { officialPlugin } = require('./officialPluginHelper');
const { register } = require('../plugins/giveaways/server');

const admin = { id: 'manager', isAdmin: true };
const alice = { id: 'alpha', roles: ['10000000000000000'] };
const bob = { id: 'beta' };
const draft = { title: 'Winterfest', rules: 'Eine Teilnahme pro Person.', until: '2099-01-19T13:00', count: 4, requireRole: false };
function setup(overrides = {}) {
    const choices = [];
    const config = { requiredRole: alice.roles[0], notifyWinners: true };
    const app = officialPlugin(ctx => register(ctx, remaining => {
        choices.push(remaining);
        return remaining - 1;
    }), { settings: { get: async () => ({ ...config }) }, calendar: require('../plugin-sdk/calendar'), ...overrides });
    const create = (user = admin, body = draft) => app.request('post', '/', user, body);
    const list = (user = admin) => app.request('get', '/', user);
    const action = (id, command, user = admin) => app.request('post', '/:id/manage', user, { command }, { id });
    const join = (id, user) => app.request('post', '/:id/entry', user, {}, { id });
    const leave = (id, user) => app.request('delete', '/:id/entry', user, {}, { id });
    return { app, config, choices, create, list, action, join, leave };
}

test('simultaneous draws consume each eligible ticket at most once and publish only on approval', async () => {
    const { app, choices, create, list, action, join } = setup();
    const { id } = await create();
    assert.equal((await list(alice)).giveaways.length, 0);
    await action(id, 'start');
    await Promise.all([join(id, alice), join(id, alice), join(id, bob)]);
    const ended = await action(id, 'end');
    assert.equal(ended.participants, 2);
    const [first, second] = await Promise.all([action(id, 'draw'), action(id, 'draw')]);
    assert.deepEqual(first, second);
    assert.deepEqual(first.winners, ['Spieler beta', 'Spieler alpha']);
    assert.deepEqual(choices, [2, 1]);
    assert.equal(first.status, 'drawn');
    app.restart();
    assert.deepEqual(await action(id, 'draw'), first);
    assert.equal(JSON.stringify(await list(alice)).includes('beta'), false);
    assert.equal(app.notices.length, 0);
    await Promise.all([action(id, 'publish'), action(id, 'publish')]);
    assert.deepEqual(app.notices.map(row => row.userId), ['beta', 'alpha']);
    assert.deepEqual((await list(bob)).giveaways[0].winners, first.winners);
    assert.equal(app.audit.filter(([name]) => name === 'drawn').length, 1);
    assert.deepEqual(choices, [2, 1]);
});

test('roles, explicit withdrawal, the deadline and admin rights hold on the server', async () => {
    const { app, config, create, list, action, join, leave } = setup();
    await assert.rejects(create(alice), /Administrator/);
    await assert.rejects(create(admin, { ...draft, count: -1 }), /Anzahl/);
    await assert.rejects(create(admin, { ...draft, until: '2000-12-24T11:50' }), /Frist/);
    const { id } = await create(admin, { ...draft, requireRole: true });
    delete config.requiredRole;
    await assert.rejects(create(admin, { ...draft, requireRole: true }), /Rolle/);
    await assert.rejects(join(id, alice), /aktiv/);
    await action(id, 'start');
    await assert.rejects(join(id, bob), /Rolle/);
    await assert.rejects(action(id, 'draw'), /beendet/);
    await assert.rejects(action(id, 'end', bob), /Administrator/);
    await join(id, alice);
    await leave(id, { id: alice.id, roles: [] });
    assert.equal((await list()).giveaways[0].participants, 0);
    await join(id, alice);
    await app.data.update('giveaways', id, { until: '2000-12-24T11:50:00.000Z' });
    await assert.rejects(join(id, admin), /aktiv/);
    await assert.rejects(leave(id, alice), /aktiv/);
    assert.equal((await list()).giveaways[0].status, 'ended');
    await assert.rejects(action(id, 'publish'), /Ziehung/);
    await action(id, 'draw');
    config.notifyWinners = false;
    await action(id, 'publish');
    assert.equal(app.notices.length, 0);
});

test('reopening a published result without recorded pending notices never resends to all winners', async () => {
    const { app, action } = setup();
    await app.data.set('giveaways', 'old', { ...draft, status: 'drawn', published: true, winners: ['winner'] });
    await app.data.set('entries', 'winner', { userId: alice.id, giveawayId: 'old' });
    app.restart();
    assert.equal((await action('old', 'publish')).published, true);
    assert.equal(app.notices.length, 0);
});

test('a deleted account leaves no readable reference and never receives an announcement', async () => {
    const { app, create, list, action, join } = setup();
    const { id } = await create();
    await action(id, 'start');
    await join(id, alice);
    await action(id, 'end');
    await action(id, 'draw');
    for (const ticket of await app.data.list('entries')) await app.data.delete('entries', ticket.id);
    assert.equal(JSON.stringify(await app.data.get('giveaways', id)).includes(alice.id), false);
    await action(id, 'publish');
    assert.equal(app.notices.length, 0);
    assert.deepEqual((await list(bob)).giveaways[0].winners, []);
});
