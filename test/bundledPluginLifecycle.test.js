// Exercise the installed bundles, including the opt-in extensions, through the real HTTP host.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');
const { bundledPluginIds, startPluginServer, loginAt } = require('./pluginTestServer');

const routes = {
    applications: '/overview',
    badges: '/badges',
    birthdays: '/',
    challenges: '/goals',
    'community-levels': '/',
    'custom-design': '/',
    'event-feedback': '/mine',
    'event-gallery': '/albums',
    'event-submissions': '/mine',
    'game-status': '/status',
    giveaways: '/',
    spielesuche: '/board',
    streaming: '/status',
    'support-tickets': '/tickets',
    tournaments: '/'
};
const adminOnly = new Set(['badges', 'custom-design']);
const ids = Object.keys(routes);
const api = id => '/api/plugins/' + id + routes[id];

test('all bundled plugins survive activation, concurrent reads, safe mode and restart', async t => {
    assert.deepEqual(ids, bundledPluginIds(), 'Every installed plugin needs a smoke route');
    const db = path.join(createTempDir('bundled-plugins'), 'dev.sqlite');
    let server, admin, member;
    async function boot(safe = false) {
        server = await startPluginServer({ DEV_SQLITE_PATH: db, PLUGINS_SAFE_MODE: String(safe) }, { seed: false });
        [admin, member] = await Promise.all(['admin', 'member'].map(id => loginAt(server.baseUrl, id)));
    }
    async function toggle(id, enabled) {
        const res = await admin.send('PUT', '/api/admin/plugins/' + id + '/enabled', { enabled });
        const body = await res.json();
        assert.equal(res.status, 200, id + ' ' + body.error);
        assert.equal(body.plugin.status, enabled ? 'on' : 'off', id);
    }
    async function read(id) {
        const res = await (adminOnly.has(id) ? admin : member).request(api(id));
        assert.equal(res.status, 200, id + ' ' + await res.clone().text());
        assert.ok(await res.json(), id);
    }
    async function checkTogether() {
        await Promise.all(ids.map(read));
        const { plugins, safeMode } = await (await admin.request('/api/admin/plugins')).json();
        assert.equal(safeMode, false);
        assert.deepEqual(plugins.filter(p => p.official && p.status === 'on' && !p.lastError).map(p => p.id), ids);
        assert.equal((await fetch(server.baseUrl + '/healthz')).status, 200);
        assert.doesNotMatch(server.output(), /unhandledRejection|uncaughtException|TypeError:|ReferenceError:/i);
    }
    await boot();
    try {
        for (const id of ids) {
            await t.test(id, async () => {
                await toggle(id, false);
                assert.equal((await admin.request(api(id))).status, 404);
                await toggle(id, true);
                assert.equal((await fetch(server.baseUrl + api(id))).status, 401);
                if (adminOnly.has(id)) assert.equal((await member.request(api(id))).status, 403);
                await read(id);
                const asset = await member.request('/plugins/' + id + '/client.js');
                assert.equal(asset.status, 200);
                assert.match(asset.headers.get('content-type'), /javascript/);
                await asset.text();
            });
        }
        await checkTogether();
    } finally { await server.stop(); }
    await boot(true);
    try {
        assert.equal((await (await admin.request('/api/admin/plugins')).json()).safeMode, true);
        await Promise.all(ids.map(async id => assert.equal((await admin.request(api(id))).status, 404, id)));
    } finally { await server.stop(); }
    await boot();
    try { await checkTogether(); }
    finally { await server.stop(); }
});
