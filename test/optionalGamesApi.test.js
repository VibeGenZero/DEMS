const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startPluginServer, loginAt } = require('./pluginTestServer');
const { createClient } = require('./helpers');

let server, admin, member, guest;
before(async () => {
    server = await startPluginServer();
    [admin, member] = await Promise.all(['admin', 'member'].map(id => loginAt(server.baseUrl, id)));
    guest = createClient(server.baseUrl);
});
after(() => server?.stop());
const api = id => '/api/plugins/' + id;
async function toggle(id, enabled) {
    const response = await admin.send('PUT', '/api/admin/plugins/' + id + '/enabled', { enabled });
    assert.equal(response.status, 200, await response.clone().text());
}

for (const id of ['tournaments', 'giveaways', 'birthdays', 'community-levels']) {
    test(id + ' starts off, denies anonymous access and reactivates without a restart', async () => {
        const path = api(id) + '/';
        assert.equal((await member.request(path)).status, 404);
        await toggle(id, true);
        assert.equal((await guest.request(path)).status, 401);
        assert.equal((await member.request(path)).status, 200);
        await toggle(id, false);
        assert.equal((await member.request(path)).status, 404);
        assert.equal((await member.request('/api/events')).status, 200);
        await toggle(id, true);
        assert.equal((await member.request(path)).status, 200);
    });
}

test('published giveaway notifies once and its link opens only while the plugin is active', async () => {
    await toggle('giveaways', true);
    const settings = await admin.send('PUT', '/api/admin/plugins/giveaways/settings', { values: { notifyWinners: true } });
    assert.equal(settings.status, 200, await settings.clone().text());
    const path = api('giveaways') + '/';
    const draft = { title: 'Winterfest', rules: 'Ein Los pro Mitglied', count: 2, until: '2099-12-24T15:00', requireRole: false };
    assert.equal((await member.send('POST', path, draft)).status, 403);
    const { id } = await (await admin.send('POST', path, draft)).json();
    const manage = async (command, client = admin) => client.send('POST', path + id + '/manage', { command });
    assert.equal((await manage('start')).status, 200);
    assert.equal((await member.send('POST', path + id + '/entry', {})).status, 200);
    assert.equal((await manage('end')).status, 200);
    assert.equal((await manage('draw', member)).status, 403);
    const draws = await Promise.all([manage('draw'), manage('draw')]);
    assert.deepEqual(await draws[0].json(), await draws[1].json());
    const inbox = '/api/user/notifications';
    const notices = async () => (await (await member.request(inbox)).json()).items.filter(item => item.target?.id === 'giveaways');
    assert.equal((await notices()).length, 0);
    for (let i = 0; i < 2; i++) assert.equal((await manage('publish')).status, 200);
    const winners = await notices();
    assert.equal(winners.length, 1);
    const url = inbox + '/' + winners[0].id + '/target';
    assert.deepEqual(await (await member.request(url)).json(), { type: 'plugin', id: 'giveaways' });
    await toggle('giveaways', false);
    assert.equal((await member.request(url)).status, 404);
    await toggle('giveaways', true);
    assert.equal((await member.request(url)).status, 200);
});

test('deleting an account while extensions are off clears private dates, tickets, ledgers, games and play windows', async () => {
    const ids = ['birthdays', 'giveaways', 'community-levels', 'spielesuche'];
    const user = await loginAt(server.baseUrl, 'newbie');
    for (const id of ids) await toggle(id, true);
    async function send(client, method, url, body) {
        const response = await client.send(method, url, body);
        assert.equal(response.status, 200, await response.clone().text());
        return response.json();
    }
    const dates = api('birthdays') + '/', draws = api('giveaways') + '/', levels = api('community-levels') + '/';
    await send(user, 'PUT', dates, { day: 29, month: 2, visible: true, greet: true });
    const draft = await send(admin, 'POST', draws, { title: 'Auslosung', rules: 'Ein Los', count: 1, until: '2099-12-24T15:00', requireRole: false });
    await send(admin, 'POST', draws + draft.id + '/manage', { command: 'start' });
    await send(user, 'POST', draws + draft.id + '/entry', {});
    await send(admin, 'PUT', levels + 'settings', { thresholds: [100], attendancePoints: 90, checkinPoints: 10, ranking: true });
    await send(user, 'PUT', levels + 'visibility', { visible: true });
    const event = await send(admin, 'POST', '/api/admin/events', {
        title: 'Privater Eintrag', status: 'active', startDate: new Date(Date.now() - 60000).toISOString(), approvalMode: 'instant'
    });
    await send(user, 'POST', '/api/events/' + event.id + '/register', {});
    await send(admin, 'POST', '/api/admin/events/' + event.id + '/end', {});
    const game = api('spielesuche');
    const zone = 'Europe/Berlin';
    const preferences = { zone, games: ['Karten'], platforms: ['PC'], languages: ['Deutsch'], windows: [{ day: 7, from: '19:00', to: '22:00' }] };
    await send(user, 'POST', game + '/play', { action: 'saveProfile', availability: preferences });
    const localStart = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10) + 'T20:00';
    await send(user, 'POST', game + '/play', { action: 'create', game: 'Kartenabend', series: { count: 3, localStart, zone } });
    const read = async (client, path) => (await client.request(path)).json();
    const before = await read(user, game + '/board');
    assert.ok(before.series);
    assert.deepEqual(before.availability, preferences);
    assert.equal((await read(user, levels)).progress.points, 90);
    for (const id of ids) await toggle(id, false);
    await send(user, 'DELETE', '/api/user/account', {});
    for (const id of ids) await toggle(id, true);
    const fresh = await loginAt(server.baseUrl, 'newbie');
    assert.equal((await read(fresh, dates)).own, null);
    assert.equal((await read(admin, dates + '?month=2&year=2028')).days.length, 0);
    assert.equal((await read(admin, draws)).giveaways.find(row => row.id === draft.id).participants, 0);
    const account = await read(fresh, levels);
    assert.equal(account.progress.points, 0);
    assert.equal(account.visible, false);
    assert.deepEqual(account.activities, []);
    const after = await read(fresh, game + '/board');
    assert.equal(after.availability, null);
    assert.equal(after.series, null);
    assert.ok(after.games.every(row => row.game !== 'Kartenabend'));
});
