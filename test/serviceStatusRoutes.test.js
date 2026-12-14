const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createTempDir, startServer, createClient } = require('./helpers');

// Service status endpoints (utils/serviceStatus.js): a server against a Discord that
// answers 503 everywhere, and the dev mock server for the admin endpoints
let discordDown;
let mock;

before(async () => {
    [discordDown, mock] = await Promise.all([
        startServer('test/fixtures/fakeDiscordServer.js', {
            SESSION_SECRET: 'service-status-secret',
            SQLITE_PATH: path.join(createTempDir('service-status-down'), 'db.sqlite'),
            DISCORD_CLIENT_ID: '123',
            DISCORD_CLIENT_SECRET: 'service-status-client-secret',
            DISCORD_GUILD_ID: '999',
            BASE_URL: 'http://127.0.0.1',
            FAKE_DISCORD_DOWN: 'true'
        }),
        startServer('dev/start.js', { DEV_SQLITE_PATH: path.join(createTempDir('service-status-mock'), 'dev.sqlite') })
    ]);
});

after(() => Promise.all([discordDown.stop(), mock.stop()]));

const byId = (status) => Object.fromEntries(status.services.map(service => [service.id, service]));

/** /api/status once the first round of checks has answered for `id`. */
async function statusAfterCheck(baseUrl, id) {
    for (let attempt = 0; attempt < 50; attempt++) {
        const status = await (await fetch(`${baseUrl}/api/status`)).json();
        if (byId(status)[id]?.state !== 'unknown') return status;
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`${id} was never checked`);
}

async function loginAs(personaId) {
    const client = createClient(mock.baseUrl);
    assert.equal((await client.request(`/auth/dev-login/${personaId}`)).status, 302);
    return client;
}

test('a Discord outage during the login sends the member to a message instead of a server error', async () => {
    const client = createClient(discordDown.baseUrl);
    const start = await client.request('/auth/discord');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const res = await client.request(`/auth/discord/callback?code=abc&state=${state}`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/?error=discord_unavailable');
});

test('members see the Discord outage with a message, without internal detail', async () => {
    const status = await statusAfterCheck(discordDown.baseUrl, 'discordApi');
    const services = byId(status);
    assert.equal(status.overall, 'down');
    assert.equal(services.discordApi.state, 'down');
    // The login follows the Discord API it depends on
    assert.equal(services.discordLogin.state, 'down');
    assert.match(services.discordApi.message, /Discord/);
    // Without a bot token the bot is not configured and stays out of the member list
    assert.equal(services.bot, undefined);
    for (const service of status.services) {
        assert.deepEqual(Object.keys(service).sort(), ['id', 'label', 'message', 'state']);
    }
});

test('the public status answers without a login', async () => {
    const res = await fetch(`${mock.baseUrl}/api/status`);
    assert.equal(res.status, 200);
    const status = await res.json();
    assert.ok(Array.isArray(status.services));
    assert.ok(status.services.every(service => service.state === 'unknown' || service.state === 'ok' || service.message !== ''));
});

test('admins read the service status with detail; members do not', async () => {
    const admin = await loginAs('admin');
    const res = await admin.request('/api/admin/system/service-status');
    assert.equal(res.status, 200);
    const status = await res.json();
    assert.deepEqual(status.services.map(service => service.id), ['discordLogin', 'discordApi', 'bot', 'database', 'ai']);
    for (const service of status.services) {
        assert.deepEqual(Object.keys(service).sort(), ['checkedAt', 'detail', 'id', 'label', 'latencyMs', 'since', 'state']);
    }

    const member = await loginAs('member');
    assert.equal((await member.request('/api/admin/system/service-status')).status, 403);
    assert.equal((await member.send('POST', '/api/admin/system/service-status/check')).status, 403);
});

test('"Jetzt prüfen" runs every check and needs the CSRF token', async () => {
    const admin = await loginAs('admin');
    assert.equal((await admin.request('/api/admin/system/service-status/check', { method: 'POST' })).status, 403);

    const res = await admin.send('POST', '/api/admin/system/service-status/check');
    assert.equal(res.status, 200);
    const status = await res.json();
    const services = byId(status);
    assert.ok(status.checkedAt);
    // Dev mock mode makes no network request to Discord
    assert.equal(services.discordApi.state, 'ok');
    assert.match(services.discordApi.detail, /Mock-Modus/);
    assert.equal(services.database.state, 'ok');
    assert.ok(Number.isFinite(services.database.latencyMs));
});
