const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');

test('only assigned controls and escaped titles are shown for one date', async () => {
    const { app, element } = await loadFrontendApp({
        '/api/event-management/draft': { id: 'draft', title: '<Stammtisch>', status: 'draft', rights: { edit: true } },
        '/api/event-management/other': { id: 'other', title: 'Runde', rights: { registrations: true } },
        '/api/event-management/other/registrations': { registrations: [{ id: 'a', name: '<Lisa>', status: 'accepted' }] }
    });
    const panel = element('event-management-content');
    await app.showEventManagement('draft');
    assert.match(panel.innerHTML, /&lt;Stammtisch&gt;/);
    assert.match(panel.innerHTML, /managed-title/);
    assert.doesNotMatch(panel.innerHTML, /managed-status|managed-grants|managed-registration/);
    await app.showEventManagement('other');
    assert.match(panel.innerHTML, /&lt;Lisa&gt;/);
    assert.match(panel.innerHTML, /managed-registration/);
    assert.doesNotMatch(panel.innerHTML, /managed-grants|managed-title|Stammtisch/);
});
