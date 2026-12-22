/** End-to-end game handoff tests use an isolated mock server and real session permissions. */
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPluginServer, loginAt } = require('./pluginTestServer');
const { ROLE_ID } = require('../dev/mockGuild');
const { createClient } = require('./helpers');
const gameRoot = '/api/plugins/spielesuche';
const suggestions = '/api/plugins/event-submissions';
const create = '/api/admin/events';
let server, admin, member, raider;
beforeEach(async () => {
    server = await startPluginServer();
    [admin, member, raider] = await Promise.all(['admin', 'member', 'raider'].map(persona => loginAt(server.baseUrl, persona)));
});
afterEach(() => server?.stop());
const game = { game: 'Nachtspiel', note: 'Ohne Anmeldung testen.', size: 7, language: 'Deutsch' };
const board = async client => (await client.request(gameRoot + '/board')).json();
const play = (client, body) => client.send('POST', gameRoot + '/play', body);
const toggle = (id, enabled) => admin.send('PUT', '/api/admin/plugins/' + id + '/enabled', { enabled });
async function host(client, title, extra = {}) {
    const result = await play(client, { action: 'create', ...game, game: title, ...extra });
    assert.equal(result.status, 200, await result.clone().text());
    return (await board(client)).games.find(row => row.game === title);
}

test('round preview is private to the lead, cancel writes nothing, and concurrent saves create one event', async () => {
    assert.equal((await toggle('event-submissions', false)).status, 200);
    const png = await require('sharp')({ create: { width: 420, height: 80, channels: 3, background: '#126' } }).png().toBuffer();
    const { token } = await (await admin.request('/api/csrf-token')).json();
    const upload = await admin.request('/api/site/media', { method: 'POST', body: png, headers: {
        'Content-Type': 'image/png', 'X-CSRF-TOKEN': token, 'X-Media-Alt': 'Rundenbanner',
        'X-Media-Kind': 'banner', 'X-Media-Visibility': 'public'
    } });
    assert.equal(upload.status, 201);
    const { id: bannerId } = await upload.json();
    const round = await host(admin, 'Runde am See', { bannerId });
    const url = gameRoot + '/draft/' + round.id;
    const art = '/api/site/media/' + bannerId;
    const active = await board(admin);
    const first = await (await admin.request(url)).json();
    assert.equal(new URL(first.prefill.bannerUrl).pathname, art);
    assert.deepEqual(await board(admin), active);
    assert.equal((await admin.send('PUT', art, { visibility: 'private' })).status, 409);
    assert.equal((await play(admin, { action: 'close', id: round.id })).status, 200);
    assert.equal((await admin.send('PUT', art, { visibility: 'private' })).status, 200);
    assert.equal((await toggle('event-submissions', true)).status, 200);
    assert.equal((await createClient(server.baseUrl).request(url)).status, 401);
    assert.equal((await member.request(url)).status, 403);
    const before = await board(admin);
    const response = await admin.request(url);
    assert.equal(response.status, 200);
    const draft = await response.json();
    assert.deepEqual(draft, { ref: round.id, prefill: {
        title: round.game, description: game.note, status: 'draft', category: 'Gamenight', startDate: round.start,
        endDate: round.end, maxParticipants: 7, bannerUrl: ''
    } });
    assert.deepEqual(await board(admin), before);
    const body = { ...draft.prefill, pluginOrigin: { plugin: 'spielesuche', ref: draft.ref } };
    const results = await Promise.all([admin.send('POST', create, body), admin.send('POST', create, body)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const event = await results.find(r => r.ok).json();
    assert.equal(event.status, 'draft');
    assert.equal(event.origin.ref, round.id);
    const roster = await (await admin.request(create + '/' + event.id + '/registrations')).json();
    assert.deepEqual(roster.data, []);
    assert.equal(roster.meta.total, 0);
    assert.equal((await admin.send('POST', create, { ...body, pluginOrigin: { plugin: 'spielesuche', ref: 'made-up' } })).status, 403);
});

test('a member proposes a closed game voluntarily once, preserving no profile, attendance or chat data', async () => {
    const round = await host(member, 'Freitagabend');
    await play(member, { action: 'close', id: round.id });
    const data = await board(member);
    assert.equal(data.canCreateEvents, false);
    assert.equal(data.canSubmitEvents, true);
    assert.deepEqual(data.recentRounds, [{ id: round.id, game: round.game }]);
    assert.ok((await board(admin)).recentRounds.every(item => item.id !== round.id));
    const url = suggestions + '/game/' + round.id;
    assert.equal((await admin.request(url)).status, 403);
    assert.equal((await member.request(url)).status, 200);
    assert.equal((await member.request(gameRoot + '/draft/' + round.id)).status, 403);
    const body = { title: 'Freitagabend für alle', description: 'Bring dein Headset mit.', category: 'Gamenight',
        gameRef: round.id, status: 'active', maxParticipants: 200, bannerUrl: 'https://example.test/bild', players: ['Lena'] };
    const propose = () => member.send('POST', suggestions + '/', body);
    assert.equal((await raider.send('POST', suggestions + '/', body)).status, 403);
    const results = await Promise.all([propose(), propose()]);
    assert.ok(results.every(row => row.ok));
    const [first, second] = await Promise.all(results.map(row => row.json()));
    assert.deepEqual(first, second);
    assert.equal(first.status, 'open');
    assert.equal(first.title, body.title);
    assert.equal(first.gameRef, round.id);
    assert.equal(first.gameFields.maxParticipants, 7);
    assert.equal(first.gameFields.bannerUrl, '');
    assert.equal(first.players, undefined);
    assert.equal((await member.send('POST', create, body)).status, 403);
    assert.equal((await member.send('POST', '/api/event-management', body)).status, 403);
    assert.equal((await toggle('event-submissions', false)).status, 200);
    assert.equal((await board(member)).canSubmitEvents, false);
    assert.equal((await propose()).status, 404);
    assert.equal((await toggle('event-submissions', true)).status, 200);
    const event = { title: first.title, status: 'draft', pluginOrigin: { plugin: 'event-submissions', ref: first.id } };
    assert.equal((await admin.send('POST', create, event)).status, 200);
    assert.equal((await admin.send('POST', create, event)).status, 409);
});

test('delegated game moderation and draft creation are separate and revoked on the next request', async () => {
    const round = await host(raider, 'Delegierte Runde');
    const newbie = await loginAt(server.baseUrl, 'newbie');
    const other = await host(newbie, 'Andere Runde');
    const moderate = action => play(raider, { action, id: other.id, moderate: true });
    assert.equal((await moderate('close')).status, 403);
    const grant = (version, permissions) => admin.send('PUT', '/api/admin/permission-roles', {
        version, roles: permissions.length ? [{ name: 'Spielteam', discordRoleIds: [ROLE_ID.RAID_TEAM], permissions }] : []
    });
    const url = gameRoot + '/draft/' + round.id;
    assert.equal((await grant(0, ['games.manage'])).status, 200);
    assert.equal((await board(raider)).canModerateGames, true);
    assert.equal((await moderate('voice')).status, 403);
    assert.equal((await moderate('close')).status, 200);
    assert.equal((await board(newbie)).games.some(row => row.id === other.id), false);
    assert.equal((await raider.request(url)).status, 403);
    assert.equal((await grant(1, ['events.manage'])).status, 200);
    assert.equal((await board(raider)).canModerateGames, false);
    assert.equal((await raider.request(url)).status, 200);
    const body = { title: 'Vereinsspiel', status: 'draft', pluginOrigin: { plugin: 'spielesuche', ref: round.id } };
    const post = input => raider.send('POST', '/api/event-management', input);
    assert.equal((await post({ ...body, maxParticipants: 999 })).status, 403);
    assert.equal((await post({ ...body, pluginOrigin: { plugin: 'spielesuche', ref: 'fremd' } })).status, 403);
    const response = await post(body);
    assert.equal(response.status, 200);
    const { id } = await response.json();
    const event = (await (await admin.request('/api/admin/all-events')).json()).find(row => row.id === id);
    assert.equal(event.maxParticipants, 7);
    assert.deepEqual(event.origin, body.pluginOrigin);
    assert.equal((await grant(2, [])).status, 200);
    assert.equal((await raider.request(url)).status, 403);
    assert.equal((await post(body)).status, 403);
});

test('disabling game search removes the optional rollup without changing event totals', async () => {
    const report = async () => (await admin.request('/api/management/insights?range=all')).json();
    const round = await host(admin, 'Statistikrunde');
    assert.equal((await play(admin, { action: 'close', id: round.id })).status, 200);
    const draft = await (await admin.request(gameRoot + '/draft/' + round.id)).json();
    const saved = await admin.send('POST', create, {
        ...draft.prefill, pluginOrigin: { plugin: 'spielesuche', ref: draft.ref }
    });
    assert.equal(saved.status, 200);
    const { id } = await saved.json();
    assert.equal((await admin.send('POST', create + '/' + id + '/end', {})).status, 200);
    const before = await report();
    assert.ok(before.activities.rounds >= 1);
    assert.equal(before.activities.linked, 1);
    assert.equal(before.activities.total, before.activities.rounds + before.activities.events - 1);
    assert.equal(before.activities.events, before.totals.events);
    assert.equal((await toggle('spielesuche', false)).status, 200);
    const after = await report();
    assert.deepEqual(after.totals, before.totals);
    assert.equal(after.activities, undefined);
});
