const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startServer, createTempDir, createClient } = require('./helpers');

test('concurrent mock servers use OS-assigned ports and their own local URL', async t => {
    const servers = await Promise.all(['one', 'two'].map(async name => {
        const dir = createTempDir('port-' + name);
        const child = await startServer('dev/start.js', {
            PORT: '0', DEV_SQLITE_PATH: path.join(dir, 'dev.sqlite'), DEV_UPLOAD_DIR: path.join(dir, 'uploads')
        });
        t.after(child.stop);
        return child;
    }));
    assert.notEqual(servers[0].baseUrl, servers[1].baseUrl);
    for (const server of servers) {
        const { port } = new URL(server.baseUrl);
        assert.ok(Number(port) > 0);
        const request = await fetch(server.baseUrl + '/api/server-info', { headers: { Origin: 'http://localhost:' + port } });
        assert.equal(request.headers.get('access-control-allow-origin'), 'http://localhost:' + port);
        assert.ok(server.output().includes('DEMS Server running at http://localhost:' + port));
        const client = createClient(server.baseUrl);
        await client.request('/auth/dev-login/member');
        const event = await (await client.request('/api/events/dev-event-open')).json();
        assert.equal(event.bannerUrl, 'http://localhost:' + port + '/dev-banners/spieleabend.svg');
    }
});
