const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeMaintenanceWindow } = require('../middleware/maintenance');
const { loadFrontendApp, isHidden } = require('./helpers');

// ── Server: start and end of a planned maintenance ─────────────────────

test('a planned maintenance window is stored as ISO dates', () => {
    const result = normalizeMaintenanceWindow('2026-12-20T18:00:00.000Z', '2026-12-20T20:30:00.000Z');
    assert.deepEqual(result, { start: '2026-12-20T18:00:00.000Z', end: '2026-12-20T20:30:00.000Z' });
});

test('empty start and end stay empty', () => {
    assert.deepEqual(normalizeMaintenanceWindow('', undefined), { start: '', end: '' });
    assert.deepEqual(normalizeMaintenanceWindow(null, '  '), { start: '', end: '' });
});

test('only a start or only an end is allowed', () => {
    assert.deepEqual(normalizeMaintenanceWindow('2026-12-20T18:00:00.000Z', ''), { start: '2026-12-20T18:00:00.000Z', end: '' });
    assert.deepEqual(normalizeMaintenanceWindow('', '2026-12-20T18:00:00.000Z'), { start: '', end: '2026-12-20T18:00:00.000Z' });
});

test('a date that cannot be read is refused in German', () => {
    assert.deepEqual(normalizeMaintenanceWindow('morgen', ''), { error: 'Der Start der Wartung ist kein gültiges Datum.' });
    assert.deepEqual(normalizeMaintenanceWindow('', '2026-13-45T99:00'), { error: 'Das Ende der Wartung ist kein gültiges Datum.' });
    assert.deepEqual(normalizeMaintenanceWindow(12345, ''), { error: 'Der Start der Wartung ist kein gültiges Datum.' });
});

test('an end before or at the start is refused', () => {
    assert.deepEqual(
        normalizeMaintenanceWindow('2026-12-20T20:00:00.000Z', '2026-12-20T18:00:00.000Z'),
        { error: 'Das Ende der Wartung muss nach dem Start liegen.' }
    );
    assert.deepEqual(
        normalizeMaintenanceWindow('2026-12-20T20:00:00.000Z', '2026-12-20T20:00:00.000Z'),
        { error: 'Das Ende der Wartung muss nach dem Start liegen.' }
    );
});

// ── Frontend: settings dialog and banner ───────────────────────────────

const ADMIN = { id: 'u-admin', username: 'mori', roles: [], isAdmin: true };

async function openDialog(settings) {
    const frontend = await loadFrontendApp({ '/api/admin/maintenance': settings });
    frontend.state.currentUser = ADMIN;
    frontend.state.csrfToken = 'test-token';
    await frontend.app.showMaintenanceModal();
    return frontend;
}

test('the dialog uses the date picker of the app, not the browser field', () => {
    const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'), 'utf8');
    assert.doesNotMatch(html, /type="datetime-local"[^>]*id="maint-planned-(start|end)"/);
    assert.match(html, /<input type="text"[^>]*id="maint-planned-start"/);
    assert.match(html, /<input type="text"[^>]*id="maint-planned-end"/);
});

test('saving sends start and end as ISO dates with the time zone', async () => {
    const frontend = await openDialog({ plannedMaintenance: true, plannedMaintenanceStart: '', plannedMaintenanceEnd: '' });
    // The admin picks 20.12.2026 18:00 and 20:30 (local time) in the pickers
    frontend.app.maintenancePickers().start.setDate(new Date(2026, 11, 20, 18, 0));
    frontend.app.maintenancePickers().end.setDate(new Date(2026, 11, 20, 20, 30));
    await frontend.app.saveMaintenanceSettings();
    const sent = JSON.parse(frontend.requests.find(request => request.method === 'PUT').body);
    assert.equal(sent.plannedMaintenanceStart, new Date(2026, 11, 20, 18, 0).toISOString());
    assert.equal(sent.plannedMaintenanceEnd, new Date(2026, 11, 20, 20, 30).toISOString());
});

test('reopening the dialog shows the stored dates in the pickers', async () => {
    const frontend = await openDialog({
        plannedMaintenance: true,
        plannedMaintenanceStart: '2026-12-20T17:00:00.000Z',
        plannedMaintenanceEnd: '2026-12-20T19:30:00.000Z'
    });
    const { start, end } = frontend.app.maintenancePickers();
    assert.equal(start.selectedDates[0].toISOString(), '2026-12-20T17:00:00.000Z');
    assert.equal(end.selectedDates[0].toISOString(), '2026-12-20T19:30:00.000Z');
});

test('a dialog without dates clears dates left from an earlier opening', async () => {
    const frontend = await openDialog({ plannedMaintenance: false, plannedMaintenanceStart: '', plannedMaintenanceEnd: '' });
    frontend.app.maintenancePickers().start.setDate(new Date(2026, 11, 20, 18, 0));
    await frontend.app.showMaintenanceModal();
    assert.equal(frontend.app.maintenancePickers().start.selectedDates.length, 0);
});

test('an end before the start is refused before anything is sent', async () => {
    const frontend = await openDialog({ plannedMaintenance: true });
    frontend.app.maintenancePickers().start.setDate(new Date(2026, 11, 20, 20, 0));
    frontend.app.maintenancePickers().end.setDate(new Date(2026, 11, 20, 18, 0));
    await frontend.app.saveMaintenanceSettings();
    assert.equal(frontend.requests.filter(request => request.method === 'PUT').length, 0);
    assert.deepEqual(frontend.toasts, ['Das Ende der Wartung muss nach dem Start liegen.']);
});

async function bannerFor(status) {
    const frontend = await loadFrontendApp({ '/api/maintenance/status': status });
    await frontend.app.checkMaintenanceStatus();
    return frontend;
}

test('a planned maintenance with dates but no text still shows its banner', async () => {
    const { element } = await bannerFor({
        plannedMaintenance: true,
        plannedMaintenanceText: '',
        plannedMaintenanceStart: new Date(Date.now() + 3600e3).toISOString(),
        plannedMaintenanceEnd: new Date(Date.now() + 7200e3).toISOString()
    });
    assert.equal(element('planned-maintenance-banner').style.display, 'block');
    assert.match(element('planned-maintenance-banner-text').textContent, /^Geplante Wartungsarbeiten \(.+ — .+\)$/);
});

test('the banner shows dates without seconds', async () => {
    const start = new Date(Date.now() + 3600e3);
    const { element } = await bannerFor({ plannedMaintenance: true, plannedMaintenanceText: 'Update', plannedMaintenanceStart: start.toISOString() });
    const text = element('planned-maintenance-banner-text').textContent;
    assert.ok(text.startsWith('Update (ab '), text);
    assert.doesNotMatch(text, /\d{2}:\d{2}:\d{2}/);
});

test('the banner disappears once the planned maintenance is over', async () => {
    const { element } = await bannerFor({
        plannedMaintenance: true,
        plannedMaintenanceText: 'Update',
        plannedMaintenanceStart: new Date(Date.now() - 7200e3).toISOString(),
        plannedMaintenanceEnd: new Date(Date.now() - 3600e3).toISOString()
    });
    assert.ok(isHidden(element('planned-maintenance-banner')));
});
