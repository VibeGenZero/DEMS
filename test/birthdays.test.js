const { test } = require('node:test');
const assert = require('node:assert/strict');
const { officialPlugin } = require('./officialPluginHelper');
const { register } = require('../plugins/birthdays/server');

const viewer = { id: 'guest' };
const member = { id: 'a' };
function setup(overrides = {}) {
    let now = '2027-12-31T23:15:00.000Z';
    const app = officialPlugin(ctx => register(ctx, () => new Date(now)), {
        calendar: { zone: () => 'Europe/Berlin' }, ...overrides
    });
    const read = (user = viewer, query = {}) => app.request('get', '/', user, {}, {}, query);
    const save = (user = member, values = {}) => app.request('put', '/', user, { month: 1, day: 1, visible: true, greet: true, ...values });
    const revoke = (user = member) => app.request('post', '/revoke', user);
    const remove = (user = member) => app.request('delete', '/', user);
    return { app, read, save, revoke, remove, clock: value => { now = value; }, tick: () => app.emit('clock.tick', { at: now }) };
}

test('no visibility or queued message without consent, revocation and deletion are independent', async () => {
    const { app, read, save, revoke, remove, tick } = setup();
    assert.equal((await read(member)).own, null);
    assert.equal(await app.card('dashboard:upcoming', viewer.id), null);
    await save(member, { visible: false, greet: false });
    assert.deepEqual((await read()).days, []);
    assert.deepEqual(Object.keys(await app.data.get('birthdays', member.id)).sort(), ['day', 'id', 'month', 'userId', 'visible']);
    await save();
    assert.deepEqual((await read()).days, [{ day: 1, name: 'Spieler a' }]);
    assert.match(JSON.stringify(await app.card('dashboard:upcoming', viewer.id)), /Spieler a/);
    await revoke();
    assert.deepEqual((await read()).days, []);
    assert.equal(await app.card('dashboard:upcoming', viewer.id), null);
    assert.deepEqual((await read(member)).own, { day: 1, month: 1, visible: false, greet: false });
    await tick();
    assert.deepEqual(app.notices, []);
    await remove();
    assert.deepEqual(await app.data.list('birthdays'), []);
    assert.deepEqual(await app.data.list('greetings'), []);
});

test('one greeting on the local calendar day even after simultaneous runs, an edit and restart', async () => {
    const { app, read, save, tick, clock } = setup();
    await save();
    await save(viewer, { greet: false });
    const month = await read();
    assert.equal(month.year, 2028);
    assert.equal(month.month, 1);
    await Promise.all([tick(), tick()]);
    assert.equal(app.notices.length, 1);
    assert.equal(app.notices[0].userId, member.id);
    assert.equal(app.notices[0].eventKey, '2028-01-01');
    app.restart();
    await save();
    await tick();
    assert.equal(app.notices.length, 1);
    clock('2029-01-01T10:00:00.000Z');
    await tick();
    assert.equal(app.notices.length, 2);
});

test('recheck a pending greeting immediately before delivery, even when the candidate list is stale', async () => {
    const { app, save, revoke, tick } = setup();
    await save();
    const list = app.data.list;
    app.data.list = async collection => {
        const rows = await list(collection);
        if (collection === 'birthdays') await revoke();
        return rows;
    };
    await tick();
    assert.equal(app.notices.length, 0);
});

test('reject invalid dates, year and foreign fields, display leap day only in a leap year', async () => {
    const { read, save, clock, app, tick } = setup();
    for (const invalid of [{ day: 31, month: 4 }, { day: 0 }, { day: 29.5 }, { month: 13 }, { day: 30, month: 2 },
        { userId: 'guest' }, { year: 2000 }, { visible: false, greet: true }]) await assert.rejects(save(member, invalid));
    await save(member, { month: 2, day: 29 });
    assert.deepEqual((await read(viewer, { year: '2027', month: '2' })).days, []);
    assert.deepEqual((await read(viewer, { year: '2028', month: '2' })).days, [{ day: 29, name: 'Spieler a' }]);
    clock('2027-02-28T15:00:00Z');
    await tick();
    assert.equal(app.notices.length, 0);
    clock('2028-02-29T12:00:00Z');
    await tick();
    assert.equal(app.notices.length, 1);
});
