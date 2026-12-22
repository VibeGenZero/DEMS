/** Optional offline rehearsal against a trusted, unpacked 3.10.0 release with dependencies installed. */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { REPO_ROOT, createTempDir, runNode, repoPath, parseLastLine, startServer, createClient } = require('../test/helpers');

const groups = {
    events: 14, users: 12, registrations: 40, comments: 8, eventTemplates: 2,
    'plugin:spielesuche:games': 6, 'plugin:spielesuche:seats': 17,
    'plugin:event-submissions:submissions': 3
};

function documentIds(file) {
    // Always a generated, stopped mock database. Read via the same adapter as the server.
    const run = runNode(`(async () => {
        const api = require(${repoPath('firebaseAdmin.js')});
        const data = {};
        for (const name of ${JSON.stringify(Object.keys(groups))}) {
            data[name] = (await api.getDocs(api.collection(api.db, name))).docs.map(snap => snap.id).sort();
        }
        await api.close();
        console.log(JSON.stringify(data));
    })()`, { SQLITE_PATH: file });
    assert.equal(run.status, 0, run.stderr);
    return parseLastLine(run.stdout);
}

async function probe(entry, file, cookie, current) {
    const server = await startServer(entry, { DEV_MOCK: 'true', DEV_SQLITE_PATH: file, DEV_UPLOAD_DIR: file + '-media' });
    try {
        const client = createClient(server.baseUrl);
        if (cookie) {
            const resumed = await fetch(server.baseUrl + '/auth/me', { headers: { cookie: 'connect.sid=' + cookie } });
            assert.equal((await resumed.json())?.id, '200000000000000003', 'Mitglied bleibt nach dem Neustart angemeldet');
        }
        if (current) {
            assert.deepEqual(await (await client.request('/api/site')).json(), { mode: 'classic', blocks: [] });
            assert.equal((await client.request('/api/user/dashboard')).status, 401);
        }
        assert.equal((await client.request('/auth/dev-login/member')).status, 302);
        const account = await (await client.request('/auth/me')).json();
        assert.equal(account.isAdmin, false);
        if (current) assert.deepEqual(account.permissions, []);
        const event = await (await client.request('/api/events/dev-event-open')).json();
        assert.equal(event.id, 'dev-event-open');
        assert.equal(event.checkinCode, undefined);
        assert.equal((await client.request('/api/admin/events')).status, 403);
        // The mock server uses a different ephemeral port on each boot.
        const banner = new URL(event.bannerUrl, server.baseUrl);
        assert.equal(banner.pathname, '/dev-banners/spieleabend.svg');
        assert.equal((await client.request(banner.pathname)).status, 200);
        const board = await (await client.request('/api/plugins/spielesuche/board')).json();
        assert.equal(board.games.length, 6);
        const admin = createClient(server.baseUrl);
        await admin.request('/auth/dev-login/admin');
        assert.equal((await (await admin.request('/auth/me')).json()).isAdmin, true);
        return client.cookie('connect.sid');
    } finally { await server.stop(); }
}

async function main() {
    if (!process.argv[2]) throw new Error('Bitte gib das lokale Verzeichnis von DEMS 3.10.0 an.');
    const source = path.resolve(process.argv[2]);
    assert.equal(JSON.parse(await fs.readFile(path.join(source, 'package.json'), 'utf8')).version, '3.10.0');
    assert.notEqual(await fs.realpath(source), await fs.realpath(REPO_ROOT));
    const legacy = path.relative(REPO_ROOT, path.join(source, 'dev/start.js'));
    const dir = createTempDir('rehearsal');
    const old = path.join(dir, 'reference.sqlite');
    const working = path.join(dir, 'candidate.sqlite');
    const restored = path.join(dir, 'return.sqlite');
    try {
        const cookie = await probe(legacy, old, null, false);
        assert.ok(cookie);
        const ids = documentIds(old);
        for (const [name, count] of Object.entries(groups)) assert.equal(ids[name].length, count, name);
        await fs.copyFile(old, working);
        for (let boot = 1; boot <= 2; boot++) {
            await probe('dev/start.js', working, cookie, true);
            assert.deepEqual(documentIds(working), ids);
            console.log('Start ' + boot + ' – alle ' + Object.values(groups).reduce((a, b) => a + b) + ' IDs unverändert.');
        }
        await fs.copyFile(old, restored);
        await probe(legacy, restored, cookie, false);
        assert.deepEqual(documentIds(restored), ids);
        console.log('Wiederanlauf mit DEMS 3.10.0 auf einer Kopie der Ausgangssicherung bestanden.');
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
