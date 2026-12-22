const { test } = require('node:test');
const assert = require('node:assert/strict');
const { searchAudit, auditCsv } = require('../utils/auditView');
const { createServiceMonitor } = require('../utils/serviceStatus');
const { createStorageMonitor } = require('../utils/storageMonitor');

const record = (id, fields = {}) => ({ id, action: 'CREATE_EVENT', adminId: '42', targetId: 'abc',
    timestamp: '2026-03-01T22:00:00.000Z', details: 'Created event "Turnier"', ...fields });

test('audit filters include the whole UTC date, never later dates, and order ties by persistent ID', () => {
    const rows = [record('z'), record('a'), record('later', { timestamp: '2026-03-02T00:00:00.000Z' }),
        record('x', { adminId: '55' }), record('y', { action: 'UPDATE_EVENT' })];
    const query = { actor: '42', action: 'CREATE_EVENT', from: '2026-03-01', to: '2026-03-01', q: 'turnIER', limit: '1' };
    const first = searchAudit(rows, query);
    assert.deepEqual(first.meta, { total: 2, limit: 1, totalPages: 2, page: 1 });
    assert.equal(first.data[0].id, 'a');
    assert.equal(searchAudit(rows.reverse(), { ...query, page: '2' }).data[0].id, 'z');
    assert.throws(() => searchAudit(rows, { to: '2026-02-31' }));
    assert.throws(() => searchAudit(rows, { limit: '-50' }));
});

test('audit redaction precedes search, export, totals and metadata', () => {
    const secret = 'sensitive-view';
    const rows = [record('ok'), ...[
        { token: secret, formAnswers: { Name: secret }, config: { secret }, password: secret },
        'Bearer ' + secret, '/srv/' + secret, 'Token: ' + secret, 'C:\\Users\\' + secret,
        'Formularantworten: ' + secret, 'https://x.de/?apiKey=' + secret,
        'checkinCode=' + secret, 'Check-in-Code: ' + secret, 'C:/Users/' + secret,
        'Fehler (/srv/' + secret + ')', 'postgresql://dems:' + secret + '@localhost/db'
    ].map((details, i) => record(String(i), { details, raw: secret }))];
    const result = searchAudit(rows, {});
    assert.doesNotMatch(JSON.stringify(result), /sensitive-view/);
    assert.equal(searchAudit(rows, { q: secret }).meta.total, 0);
    const csv = auditCsv(result.data);
    assert.doesNotMatch(csv, /sensitive-view/);
    assert.match(csv, /Turnier/);
});

test('storage measurements are cached independently of failed checks without exposing paths', async () => {
    let count = 0;
    const cache = createStorageMonitor({ uploads: async () => { count++; return 42; }, database: async () => { throw Error('/private/data'); } });
    assert.equal(cache.snapshot().updatedAt, null);
    await cache.measure();
    assert.equal(cache.snapshot().uploadsBytes, 42);
    assert.equal(cache.snapshot().dataBytes, null);
    assert.ok(cache.snapshot().updatedAt);
    assert.equal(count, 1);
    assert.doesNotMatch(JSON.stringify(cache.snapshot()), /private/);
});

test('last successful service checks survive a failed probe', async () => {
    let online = true;
    const monitor = createServiceMonitor({ checks: { bot: async () => ({ state: online ? 'ok' : 'down' }) }, log() {} });
    await monitor.runChecks();
    const before = monitor.diagnostics().find(service => service.id === 'bot').lastSuccessAt;
    assert.ok(before);
    online = false;
    await monitor.runChecks();
    const after = monitor.diagnostics().find(service => service.id === 'bot');
    assert.equal(after.state, 'down');
    assert.equal(after.lastSuccessAt, before);
});
