/** Real sessions, CSRF, SQLite and mock Discord for event workflows in 4.0. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir, startServer, createClient } = require('./helpers');
const { EVENT_ID, SERIES_EVENT_IDS } = require('../dev/seedData');
const { PERSONAS } = require('../dev/mockGuild');

let server;
const persona = id => PERSONAS.find(item => item.id === id);
before(async () => {
    const dir = createTempDir('event-track');
    server = await startServer('dev/start.js', {
        DEV_SQLITE_PATH: path.join(dir, 'events.sqlite'),
        DEV_UPLOAD_DIR: path.join(dir, 'uploads'),
        TIMEZONE: 'Europe/Berlin'
    });
});
after(() => server?.stop());

async function login(name) {
    const client = createClient(server.baseUrl);
    const result = await client.request('/auth/dev-login/' + name);
    assert.equal(result.status, 302);
    return client;
}

test('the listing exposes a safe per-date capacity and status snapshot and the calendar time zone', async () => {
    const member = await login('member');
    const listing = await (await member.request('/api/events?upcoming=1&limit=100')).json();
    assert.equal(listing.meta.timeZone, 'Europe/Berlin');
    const series = listing.data.find(event => event.seriesId);
    assert.deepEqual(series.seriesDates.map(item => item.id), SERIES_EVENT_IDS);
    for (const date of series.seriesDates) {
        assert.equal(typeof date.places.taken, 'number');
        assert.ok(Object.hasOwn(date, 'myStatus'));
        for (const key of ['formAnswers', 'checkinCode', 'participants']) assert.equal(Object.hasOwn(date, key), false);
    }
});

async function createEvent(admin, fields = {}) {
    const response = await admin.send('POST', '/api/admin/events', {
        title: 'Gemeinsamer Abend', status: 'active', approvalMode: 'instant', startDate: new Date(Date.now() + 86_400_000 * 90).toISOString(),
        ...fields
    });
    const data = await response.json();
    assert.ok(response.ok, JSON.stringify(data));
    return data.id;
}

test('the conflict check only reveals my confirmed active events, never another account or a draft, and does not block joining', async () => {
    const admin = await login('admin');
    const member = await login('member');
    const other = await login('raider');
    const first = await createEvent(admin);
    const second = await createEvent(admin);
    const draft = await createEvent(admin, { status: 'draft' });
    const check = id => '/api/events/' + id + '/conflicts';
    assert.ok((await member.send('POST', '/api/events/' + first + '/register', {})).ok);
    const report = await (await member.request(check(second))).json();
    assert.deepEqual(report.conflicts.map(row => row.id), [first]);
    assert.deepEqual((await (await other.request(check(second))).json()).conflicts, []);
    assert.equal((await member.request(check(draft))).status, 404);
    assert.ok((await member.send('POST', '/api/events/' + second + '/register', {})).ok);
});

test('the event QR contains only the canonical server link and obeys session and draft visibility', async () => {
    const member = await login('member');
    const event = await (await member.request('/api/events/' + EVENT_ID.RUNNING)).json();
    const url = new URL(event.shareUrl);
    assert.equal(url.hash, '#event/' + event.id);
    assert.equal(url.search + url.username + url.password, '');
    const png = await member.request('/api/events/' + event.id + '/share-qr?code=private');
    assert.equal(png.headers.get('content-type'), 'image/png');
    const expected = await require('qrcode').toBuffer(event.shareUrl);
    assert.deepEqual(Buffer.from(await png.arrayBuffer()), expected);
    assert.equal((await member.request('/api/events/' + EVENT_ID.DRAFT + '/share-qr')).status, 404);
    assert.equal((await createClient(server.baseUrl).request('/api/events/' + event.id + '/share-qr')).status, 401);
});

test('registration management is scoped to the registration’s own event even with a swapped registration ID', async () => {
    const admin = await login('admin');
    const member = await login('member');
    const raider = await login('raider');
    const grants = [{ userId: persona('member').userId, edit: false, registrations: true }];
    const first = await createEvent(admin, { approvalMode: 'manual', coOrganizers: grants });
    const other = await createEvent(admin, { approvalMode: 'manual' });
    const register = async id => (await raider.send('POST', '/api/events/' + id + '/register', {})).json();
    const own = await register(first);
    const foreign = await register(other);
    const url = '/api/event-management/' + first;
    assert.equal((await member.send('PUT', url, { title: 'Kein Bearbeitungsrecht' })).status, 403);
    const rows = await (await member.request(url + '/registrations')).json();
    assert.equal(rows.registrations.length, 1);
    assert.equal(rows.registrations[0].formAnswers, undefined);
    assert.equal((await member.send('PUT', url + '/registrations/' + foreign.id, { status: 'accepted' })).status, 404);
    assert.equal((await member.send('PUT', url + '/registrations/' + own.id, { status: 'accepted' })).status, 200);
    assert.equal((await (await raider.request('/api/events/' + other + '/my-registration')).json()).status, 'pending');
    assert.equal((await (await raider.request('/api/events/' + first + '/my-registration')).json()).status, 'accepted');
    assert.equal((await member.request('/api/admin/all-events')).status, 403);
});

test('organizer IDs are validated and admin copies never inherit grants', async () => {
    const admin = await login('admin');
    const member = await login('member');
    const grant = { userId: persona('member').userId, edit: true, registrations: false };
    const id = await createEvent(admin, { coOrganizers: [grant], status: 'draft' });
    const path = '/api/admin/events/' + id;
    for (const rows of [[grant, grant], [{ ...grant, userId: '123456789012345678' }], [{ ...grant, edit: false }], { edit: true }]) {
        assert.equal((await admin.send('PUT', path + '/organizers', { coOrganizers: rows })).status, 400);
    }
    const copy = await (await admin.send('POST', path + '/duplicate', {})).json();
    const list = await (await member.request('/api/event-management')).json();
    assert.ok(list.events.some(event => event.id === id));
    assert.ok(!list.events.some(event => event.id === copy.id));
    assert.equal((await member.request('/api/events/' + id)).status, 404);
    assert.equal((await member.send('POST', '/api/event-management', { title: 'Nein' })).status, 403);
});
