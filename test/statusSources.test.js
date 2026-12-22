const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const server = { name: 'Survival', url: 'https://status.example.org/game', showPlayers: true, public: true };
const sources = rows => ({ GAME_STATUS_SOURCES: JSON.stringify(rows) });
const twitch = {
    TWITCH_CLIENT_ID: 'local-client', TWITCH_APP_ACCESS_TOKEN: 'internal-token',
    TWITCH_CHANNELS: JSON.stringify([
        { id: '5501', name: 'Teamplay', visible: true }, { id: '5502', name: 'Zweite Runde', visible: true },
        { id: '5503', name: 'Privat', visible: false }
    ])
};

test('ten server readers share one validated response, failures keep only the time of the last success', async () => {
    const { gameStatusReader } = require('../plugin-sdk/statusSources');
    let time = Date.UTC(2026, 11, 22), count = 0;
    const reader = gameStatusReader(sources([server]), {
        now: () => time, request: async url => {
            assert.equal(url.href, server.url);
            if (++count === 2) throw new Error('timeout');
            return { status: 200, json: { online: true, players: 5, capacity: 16 } };
        }
    });
    const first = await Promise.all(Array.from({ length: 10 }, () => reader.read()));
    assert.equal(count, 1);
    const success = first[0].servers[0];
    assert.equal(success.state, 'online');
    assert.equal(success.players, 5);
    assert.equal(success.capacity, 16);
    assert.doesNotMatch(JSON.stringify(first), /https|example.org/);
    time += 61000;
    const failure = (await reader.read()).servers[0];
    assert.equal(count, 2);
    assert.equal(failure.state, 'unknown');
    assert.equal(failure.lastSuccessAt, success.checkedAt);
    assert.notEqual(failure.checkedAt, failure.lastSuccessAt);
    assert.equal(failure.players, undefined);
});

test('server addresses are operator-approved HTTPS only and hidden occupancy stays private', async () => {
    const { gameStatusReader } = require('../plugin-sdk/statusSources');
    let requests = 0;
    const request = async () => { requests++; return { status: 200, json: { online: true, players: 6, capacity: 8 } }; };
    for (const url of ['http://status.example.org', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost',
        'https://metadata.google.internal', 'https://user:pass@status.example.org', 'https://example.org:8443/status',
        'https://example.org/status?token=secret', 'https://example.org/#path']) {
        const reader = gameStatusReader(sources([{ ...server, url }]), { request });
        assert.deepEqual((await reader.read()).servers, []);
    }
    assert.equal(requests, 0);
    const reader = gameStatusReader(sources([{ ...server, public: false, showPlayers: false }]), { request });
    const status = await reader.read();
    assert.equal(status.servers[0].players, undefined);
    assert.equal(status.servers[0].capacity, 8);
    assert.equal(reader.publicEnabled, false);
    assert.equal(requests, 1);
});

test('status transport pins a public record, rejects private answers, redirects, excess size and wrong media types', async () => {
    const { readProviderJson } = require('../plugin-sdk/statusHttp');
    let count = 0;
    const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
    const transport = async (url, options) => {
        count++;
        assert.equal(options.servername, 'status.example.org');
        options.lookup(url.hostname, {}, (error, ip) => { assert.ifError(error); assert.equal(ip, '93.184.216.34'); });
        const response = Readable.from([Buffer.from('{"online":true}')]);
        response.statusCode = 200;
        response.headers = { 'content-type': 'application/json' };
        return response;
    };
    const url = new URL(server.url);
    for (const address of ['127.0.0.1', '10.0.0.1', '172.17.0.1', '192.168.3.2', '169.254.169.254', '100.64.1.1', '::1']) {
        await assert.rejects(readProviderJson(url, { lookup: async () => [...await lookup(), { address }], transport }));
    }
    assert.equal(count, 0);
    assert.equal((await readProviderJson(url, { lookup, transport })).json.online, true);
    for (const [statusCode, type, body] of [[302, 'application/json', '{}'], [200, 'text/html', '{}'], [200, 'application/json', ' '.repeat(2048) + '{}']]) {
        await assert.rejects(readProviderJson(url, { lookup, maxBytes: 1024, transport: async () => Object.assign(
            Readable.from([Buffer.from(body)]), { statusCode, headers: { 'content-type': type, location: 'https://elsewhere.test' } }
        ) }));
    }
    await assert.rejects(readProviderJson(url, { lookup: () => new Promise(() => {}), transport, timeoutMs: 5 }));
});

test('the Twitch adapter batches approved IDs only, limits links and backs off on the provider reset header', async () => {
    const { streamReader } = require('../plugin-sdk/statusSources');
    let time = Date.UTC(2026, 11, 22), count = 0;
    const live = { id: '991234', user_id: '5501', user_login: 'team_de', title: 'Runde 1', type: 'live', started_at: new Date(time).toISOString() };
    const reader = streamReader(twitch, { now: () => time, request: async (url, options) => {
        assert.equal(url.origin + url.pathname, 'https://api.twitch.tv/helix/streams');
        assert.deepEqual(url.searchParams.getAll('user_id'), ['5501', '5502']);
        assert.equal(options.headers.Authorization, 'Bearer internal-token');
        count++;
        if (count === 2) return { status: 429, reset: time / 1000 + 300 };
        return { status: 200, json: { data: [live, { ...live, user_id: '5503' }, { ...live, user_id: '5502', user_login: 'evil/path' }] } };
    } });
    const first = (await Promise.all([reader.read(), reader.read()]))[0];
    assert.equal(first.state, 'ok');
    assert.equal(count, 1);
    assert.deepEqual(first.live.map(row => row.login), ['team_de']);
    assert.equal(first.live[0].session, live.id);
    assert.doesNotMatch(JSON.stringify(first), /internal-token|5503|evil|local-client/);
    time += 61000;
    assert.equal((await reader.read()).state, 'quota');
    time += 120000;
    assert.deepEqual((await reader.read()).live, []);
    assert.equal(count, 2);
    time += 181000;
    assert.equal((await reader.read()).state, 'ok');
    assert.equal(count, 3);
    const offline = streamReader({ ...twitch, TWITCH_APP_ACCESS_TOKEN: '' }, { request: () => assert.fail() });
    assert.equal((await offline.read()).state, 'credentials');
});

test('official, active and manifest gates precede every read and only released game servers populate the public snapshot', async () => {
    const { createSourcesApi } = require('../plugin-sdk/sourceApi');
    const config = sources([server, { ...server, name: 'Privat', public: false, url: 'https://other.example.org/game' }]);
    let calls = 0, active = true;
    const blocks = [];
    const host = { active: () => active, registerSurface: block => blocks.push(block), disableCallbacks: [] };
    const options = {
        env: config, host, id: 'game-status', official: true, requirePermission() {}, requireOpen() {},
        request: async () => { calls++; return { status: 200, json: { online: true, players: 5, capacity: 16 } }; }
    };
    for (const extra of [{ official: false }, { id: 'alpha' }, { requirePermission() { throw new Error('Berechtigung fehlt'); } }]) {
        await assert.rejects(createSourcesApi({ ...options, ...extra }).gameStatus());
    }
    const api = createSourcesApi(options);
    api.publicGameStatus();
    assert.equal(blocks.length, 1);
    await assert.rejects(api.gameStatus('https://unapproved.example.org'));
    assert.equal(calls, 0);
    await api.gameStatus();
    assert.equal(calls, 2);
    assert.match(JSON.stringify(blocks[0].content), /Survival/);
    assert.doesNotMatch(JSON.stringify(blocks[0].content), /Privat|https|example/);
    active = false;
    await assert.rejects(api.gameStatus());
    assert.equal(calls, 2);
});

test('stream alerts require an approved channel and opt-in and deliver once per recipient and broadcast across restarts', async () => {
    const { officialPlugin } = require('./officialPluginHelper');
    const { register } = require('../plugins/streaming/server');
    let session = '1234';
    const channel = { name: 'Teamplay', id: '5501' };
    const live = () => ({ ...channel, title: 'Neues Spiel', login: 'team_de', session, startedAt: new Date().toISOString() });
    const app = officialPlugin(register, { sources: { streams: async () => ({
        state: 'ok', channels: [channel], checkedAt: new Date().toISOString(), live: session ? [live()] : []
    }) } });
    const tick = () => app.emit('clock.tick', { at: new Date().toISOString() });
    const subscribe = (id, enabled = true, channelId = '5501') => app.request('put', '/alerts', { id }, { channelId, enabled });
    await tick();
    assert.equal(app.notices.length, 0);
    await assert.rejects(subscribe('alice', true, 'unknown'), { status: 400 });
    await Promise.all([subscribe('alice'), subscribe('bob')]);
    await Promise.all([tick(), tick(), tick()]);
    app.restart();
    await tick();
    assert.deepEqual(app.notices.map(row => row.userId).sort(), ['alice', 'bob']);
    const widget = await app.card('dashboard:live', 'alice');
    assert.equal(widget.links[0].login, 'team_de');
    assert.match(widget.links[0].label, /Neues Spiel/);
    session = '';
    await tick();
    await subscribe('bob', false);
    session = '5678';
    await tick();
    assert.deepEqual(app.notices.slice(2).map(row => row.userId), ['alice']);
    assert.notEqual(app.notices[0].eventKey, app.notices.at(-1).eventKey);
});
