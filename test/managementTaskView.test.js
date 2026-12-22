const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');
const { assertNoInlineHandlers } = require('./htmlSource');

test('staff task view escapes all names and offers only authorized shortcuts', async () => {
    const { app } = await loadFrontendApp();
    const row = { id: 'a', title: '<Termine>', deadline: null, kind: 'pending', entries: [{ id: 'p', name: '<Name>' }] };
    const tasks = { items: [row], counts: { pending: 1, offered: 0 }, drafts: [] };
    const html = app.renderManagementTasks(tasks, { permissions: [] });
    assert.match(html, /&lt;Termine&gt;/);
    assert.match(html, /&lt;Name&gt;/);
    assert.match(html, /<a class="btn btn-secondary[^"]*" href="#event-management\/a\/pending">/);
    assert.doesNotMatch(html, /import|\/new|Vorschläge/);
    assertNoInlineHandlers(html);
    const full = app.renderManagementTasks({ ...tasks, drafts: [{ id: 'draft', title: 'Entwurf' }] }, { isAdmin: true });
    assert.match(full, /#management\/import/);
    assert.match(full, /#event-editor\/new/);
    assert.match(full, /#event-editor\/draft/);
    const suggestions = app.renderManagementTasks({ ...tasks, items: [{ ...row, kind: 'suggestions' }] }, { isAdmin: true });
    assert.match(suggestions, /<a class="btn btn-secondary[^"]*" href="#p\/event-submissions">/);
});
