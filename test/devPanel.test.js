/**
 * Dev panel server side (docs/superpowers/specs/2026-12-16-dev-panel-design.md):
 * the mock-only dev API under /api/dev and the console page under /dev/console/.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createTempDir, startServer, createClient } = require('./helpers');

let server;

before(async () => {
    const tmpDir = createTempDir('dev-panel');
    server = await startServer('dev/start.js', {
        DEV_SQLITE_PATH: path.join(tmpDir, 'dev.sqlite'),
        DEV_UPLOAD_DIR: path.join(tmpDir, 'uploads')
    });
});

after(() => server.stop());

async function loginAs(personaId) {
    const client = createClient(server.baseUrl);
    const res = await client.request(`/auth/dev-login/${personaId}`);
    assert.equal(res.status, 302);
    return client;
}

const json = async (res) => res.json();

test('server info flags the mock mode', async () => {
    const info = await json(await createClient(server.baseUrl).request('/api/server-info'));
    assert.equal(info.devMock, true);
});

test('dev routes need a login', async () => {
    const res = await createClient(server.baseUrl).request('/api/dev/state');
    assert.equal(res.status, 401);
});

test('dev mutations need the CSRF token', async () => {
    const client = await loginAs('member');
    const res = await client.request('/api/dev/services/bot', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: 'down' })
    });
    assert.equal(res.status, 403);
});

test('the dev state names simulations, services, maintenance and the latest release', async () => {
    const client = await loginAs('member');
    const res = await client.request('/api/dev/state');
    assert.equal(res.status, 200);
    const state = await res.json();
    assert.deepEqual(state.simulations, {});
    assert.ok(state.services.services.some(service => service.id === 'discordApi'));
    assert.equal(typeof state.maintenance.plannedMaintenance, 'boolean');
    assert.equal(state.release.version, require('../updates.json').releases[0].version);
});

test('a simulated Discord-API outage shows in the public and the admin status', async () => {
    const member = await loginAs('member');
    const set = await member.send('PUT', '/api/dev/services/discordApi', { state: 'down' });
    assert.equal(set.status, 200);
    const snapshot = await set.json();
    assert.equal(snapshot.services.find(service => service.id === 'discordApi').state, 'down');
    try {
        const status = await json(await member.request('/api/status'));
        assert.equal(status.overall, 'down');

        const admin = await loginAs('admin');
        const adminStatus = await json(await admin.request('/api/admin/system/service-status'));
        const api = adminStatus.services.find(service => service.id === 'discordApi');
        assert.equal(api.state, 'down');
        assert.equal(api.detail, 'Simuliert (Dev-Panel)');
    } finally {
        const cleared = await member.send('PUT', '/api/dev/services/discordApi', { state: 'ok' });
        assert.equal(cleared.status, 200);
    }
    const after = await json(await member.request('/api/status'));
    assert.equal(after.overall, 'ok');
});

test('"Jetzt prüfen" of the dev panel runs the checks', async () => {
    const client = await loginAs('member');
    const res = await client.send('POST', '/api/dev/services/check');
    assert.equal(res.status, 200);
    assert.ok((await res.json()).checkedAt);
});

test('bad service input is refused', async () => {
    const client = await loginAs('member');
    for (const [id, state] of [['nope', 'down'], ['bot', 'kaputt'], ['bot', undefined]]) {
        const res = await client.send('PUT', `/api/dev/services/${id}`, { state });
        assert.equal(res.status, 400, `${id}/${state}`);
        const { error } = await res.json();
        assert.ok(typeof error === 'string' && error.length > 0);
    }
    const state = await json(await client.request('/api/dev/state'));
    assert.deepEqual(state.simulations, {});
});

test('planned maintenance starts in the given minutes', async () => {
    const client = await loginAs('member');
    const before = Date.now();
    const res = await client.send('POST', '/api/dev/maintenance', { startInMinutes: 2, durationMinutes: 30 });
    assert.equal(res.status, 200);
    try {
        const status = await json(await client.request('/api/maintenance/status'));
        assert.equal(status.plannedMaintenance, true);
        assert.match(status.plannedMaintenanceStart, /Z$/);
        assert.match(status.plannedMaintenanceEnd, /Z$/);
        const start = Date.parse(status.plannedMaintenanceStart);
        const end = Date.parse(status.plannedMaintenanceEnd);
        assert.equal(end - start, 30 * 60 * 1000);
        assert.ok(Math.abs(start - (before + 2 * 60 * 1000)) < 5000);
    } finally {
        const off = await client.send('DELETE', '/api/dev/maintenance');
        assert.equal(off.status, 200);
    }
    const status = await json(await client.request('/api/maintenance/status'));
    assert.notEqual(status.plannedMaintenance, true);
});

test('bad minutes are refused', async () => {
    const client = await loginAs('member');
    for (const body of [
        { startInMinutes: -1, durationMinutes: 30 },
        { startInMinutes: 'x', durationMinutes: 30 },
        { startInMinutes: 0, durationMinutes: 0 },
        {}
    ]) {
        const res = await client.send('POST', '/api/dev/maintenance', body);
        assert.equal(res.status, 400, JSON.stringify(body));
        assert.ok((await res.json()).error);
    }
});

test('a reset reseeds and keeps the developer logged in', async () => {
    const client = await loginAs('member');
    const me = await json(await client.request('/auth/me'));
    const res = await client.send('POST', '/api/dev/reset');
    assert.equal(res.status, 200);
    assert.ok((await res.json()).counts);
    assert.equal((await json(await client.request('/auth/me'))).id, me.id);
    const events = await json(await client.request('/api/events'));
    assert.ok(events.data.some(event => String(event.id).startsWith('dev-event')));
});

test('the console page may eval, the app page may not', async () => {
    const client = createClient(server.baseUrl);
    const consolePage = await client.request('/dev/console/');
    assert.equal(consolePage.status, 200);
    const consoleCsp = consolePage.headers.get('content-security-policy');
    assert.match(consoleCsp, /script-src 'self' 'unsafe-eval'/);
    assert.match(consoleCsp, /frame-ancestors 'self'/);
    assert.match(await consolePage.text(), /id="dev-console"/);

    const script = await client.request('/dev/console/console.js');
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-security-policy'), /unsafe-eval/);

    const appCsp = (await client.request('/')).headers.get('content-security-policy');
    assert.doesNotMatch(appCsp, /unsafe-eval/);
    assert.match(appCsp, /frame-src 'self'/);
});

test('the console page has no inline script or style', async () => {
    const html = await (await createClient(server.baseUrl).request('/dev/console/')).text();
    assert.doesNotMatch(html, /<style|\sstyle=|<script(?![^>]*\ssrc=)/);
});
