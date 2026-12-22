const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');

test('activity and diagnostics display plain text, stable pagination, unavailable values and last success', async () => {
    const { app } = await loadFrontendApp();
    const html = app.renderAuditResults({ data: [{ action: '<a>', adminId: '<actor>', details: { keys: ['<key>'] } }],
        meta: { page: 1, totalPages: 2, total: 15 } }, 'q=%3Ca%3E');
    assert.match(html, /&lt;actor&gt;/);
    assert.match(html, /&lt;key&gt;/);
    assert.match(html, /data-page="2"/);
    assert.match(html, /audit-log\/export\?q=%3Ca%3E/);
    const metrics = app.renderDiagnostics({ storage: { uploadsBytes: null, dataBytes: 1024 },
        services: [{ id: 'database', label: 'Datenbank', state: 'down', lastSuccessAt: '2026-03-01T22:00:00Z' }] });
    assert.match(metrics, /nicht verfügbar/i);
    assert.match(metrics, /Datenbank/);
    assert.match(metrics, /gestört/i);
    assert.match(metrics, /2026/);
});
