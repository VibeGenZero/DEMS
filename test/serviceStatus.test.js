const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServiceMonitor, probeDiscordApi, worstState } = require('../utils/serviceStatus');

// A clock the tests move by hand
function clock(start = '2026-12-14T12:00:00.000Z') {
    let now = new Date(start).getTime();
    return { now: () => new Date(now), advance: (ms) => { now += ms; } };
}

const ok = (detail = '') => async () => ({ state: 'ok', detail });

function monitorWith(checks, options = {}) {
    const time = options.time || clock();
    const monitor = createServiceMonitor({
        checks: {
            discordApi: ok(), bot: ok(), database: ok(), discordLogin: ok(), ai: ok(),
            ...checks
        },
        now: time.now,
        log: () => {},
        ...options
    });
    return { monitor, time };
}

const byId = (snapshot, id) => snapshot.services.find(service => service.id === id);

test('the worst state wins, off and unknown do not count', () => {
    assert.equal(worstState(['ok', 'degraded', 'ok']), 'degraded');
    assert.equal(worstState(['ok', 'down', 'degraded']), 'down');
    assert.equal(worstState(['ok', 'off', 'unknown']), 'ok');
    assert.equal(worstState([]), 'ok');
});

test('before the first check every service is unknown', () => {
    const { monitor } = monitorWith({});
    for (const service of monitor.adminSnapshot().services) assert.equal(service.state, 'unknown', service.id);
});

test('a check sets state, detail, latency and the time of the check', async () => {
    const { monitor, time } = monitorWith({ database: async () => ({ state: 'ok', detail: 'SQLite', latencyMs: 3 }) });
    await monitor.runChecks();
    const database = byId(monitor.adminSnapshot(), 'database');
    assert.equal(database.state, 'ok');
    assert.equal(database.detail, 'SQLite');
    assert.equal(database.latencyMs, 3);
    assert.equal(database.checkedAt, time.now().toISOString());
    assert.equal(database.label, 'Datenbank');
});

test('since only moves when the state changes', async () => {
    let state = 'ok';
    const { monitor, time } = monitorWith({ discordApi: async () => ({ state }) });
    await monitor.runChecks();
    const firstSince = byId(monitor.adminSnapshot(), 'discordApi').since;
    time.advance(60_000);
    await monitor.runChecks();
    assert.equal(byId(monitor.adminSnapshot(), 'discordApi').since, firstSince);
    state = 'down';
    time.advance(60_000);
    await monitor.runChecks();
    assert.equal(byId(monitor.adminSnapshot(), 'discordApi').since, time.now().toISOString());
});

test('a check that throws or hangs counts as down', async () => {
    const { monitor } = monitorWith({
        database: async () => { throw new Error('SQLITE_BUSY'); },
        discordApi: () => new Promise(() => {})
    }, { checkTimeoutMs: 20 });
    await monitor.runChecks();
    const snapshot = monitor.adminSnapshot();
    assert.equal(byId(snapshot, 'database').state, 'down');
    assert.equal(byId(snapshot, 'database').detail, 'Prüfung fehlgeschlagen: SQLITE_BUSY');
    assert.equal(byId(snapshot, 'discordApi').state, 'down');
    assert.equal(byId(snapshot, 'discordApi').detail, 'Keine Antwort (Zeitüberschreitung).');
});

test('one passive failure means degraded, three within ten minutes mean down', async () => {
    const { monitor, time } = monitorWith({});
    await monitor.runChecks();
    monitor.report('discordLogin', { ok: false, detail: 'Token-Austausch: HTTP 502' });
    assert.equal(byId(monitor.adminSnapshot(), 'discordLogin').state, 'degraded');
    assert.equal(byId(monitor.adminSnapshot(), 'discordLogin').detail, 'Token-Austausch: HTTP 502');
    time.advance(60_000);
    monitor.report('discordLogin', { ok: false, detail: 'Token-Austausch: HTTP 502' });
    monitor.report('discordLogin', { ok: false, detail: 'Token-Austausch: HTTP 503' });
    assert.equal(byId(monitor.adminSnapshot(), 'discordLogin').state, 'down');
});

test('a passive success clears the failures', async () => {
    const { monitor } = monitorWith({});
    await monitor.runChecks();
    monitor.report('ai', { ok: false, detail: 'x' });
    monitor.report('ai', { ok: true });
    assert.equal(byId(monitor.adminSnapshot(), 'ai').state, 'ok');
});

test('passive failures expire after ten minutes', async () => {
    const { monitor, time } = monitorWith({});
    await monitor.runChecks();
    monitor.report('ai', { ok: false, detail: 'x' });
    time.advance(10 * 60_000 + 1);
    assert.equal(byId(monitor.adminSnapshot(), 'ai').state, 'ok');
});

test('the login follows a Discord API that is down', async () => {
    const { monitor } = monitorWith({ discordApi: async () => ({ state: 'down', detail: 'HTTP 503' }) });
    await monitor.runChecks();
    const login = byId(monitor.adminSnapshot(), 'discordLogin');
    assert.equal(login.state, 'down');
    assert.equal(login.detail, 'Discord-API nicht erreichbar');
});

test('a service that is not configured stays off, even after a passive failure', async () => {
    const { monitor } = monitorWith({ ai: async () => ({ state: 'off', detail: 'Keine KI eingerichtet' }) });
    await monitor.runChecks();
    monitor.report('ai', { ok: false, detail: 'x' });
    assert.equal(byId(monitor.adminSnapshot(), 'ai').state, 'off');
});

test('members see configured services, a message only for a problem and no internal detail', async () => {
    const { monitor } = monitorWith({
        bot: async () => ({ state: 'down', detail: 'WebSocket closed 4004' }),
        ai: async () => ({ state: 'off' })
    });
    await monitor.runChecks();
    const snapshot = monitor.publicSnapshot();
    assert.equal(snapshot.overall, 'down');
    assert.deepEqual(snapshot.services.map(service => service.id), ['discordLogin', 'discordApi', 'bot', 'database']);
    const bot = byId(snapshot, 'bot');
    assert.deepEqual(Object.keys(bot).sort(), ['id', 'label', 'message', 'state']);
    assert.match(bot.message, /Discord-Bot/);
    assert.doesNotMatch(JSON.stringify(snapshot), /4004/);
    assert.equal(byId(snapshot, 'database').message, '');
});

test('a state change is logged once', async () => {
    const lines = [];
    let state = 'ok';
    const time = clock();
    const monitor = createServiceMonitor({
        checks: { discordApi: async () => ({ state, detail: 'HTTP 503' }) },
        now: time.now,
        log: (line) => lines.push(line)
    });
    await monitor.runChecks();
    state = 'down';
    await monitor.runChecks();
    await monitor.runChecks();
    state = 'ok';
    await monitor.runChecks();
    // The login follows the API, so it changes (and is logged) with it
    assert.deepEqual(lines, [
        '⚠️ Dienst Discord-Login: gestört (Discord-API nicht erreichbar)',
        '⚠️ Dienst Discord-API: gestört (HTTP 503)',
        '✅ Dienst Discord-Login: wieder in Ordnung',
        '✅ Dienst Discord-API: wieder in Ordnung'
    ]);
});

// ── Discord API probe ──────────────────────────────────────────────────

const answer = (status) => async () => ({ status, ok: status >= 200 && status < 300 });

test('the Discord probe maps the answer to a state', async () => {
    assert.equal((await probeDiscordApi({ fetchImpl: answer(200) })).state, 'ok');
    assert.equal((await probeDiscordApi({ fetchImpl: answer(429) })).state, 'degraded');
    assert.equal((await probeDiscordApi({ fetchImpl: answer(502) })).state, 'down');
    assert.equal((await probeDiscordApi({ fetchImpl: answer(502) })).detail, 'Discord antwortet mit HTTP 502.');
    const offline = await probeDiscordApi({ fetchImpl: async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); } });
    assert.equal(offline.state, 'down');
    assert.equal(offline.detail, 'Discord nicht erreichbar (ENOTFOUND).');
});

test('a slow Discord answer counts as degraded', async () => {
    let now = 0;
    const slow = async () => { now += 2500; return { status: 200, ok: true }; };
    const result = await probeDiscordApi({ fetchImpl: slow, clock: () => now });
    assert.equal(result.state, 'degraded');
    assert.equal(result.latencyMs, 2500);
});
