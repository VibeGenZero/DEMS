const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadFrontendApp, REPO_ROOT } = require('./helpers');

// Admin dashboard layout (3.1.0, variant A): two main actions in the header, the
// admin areas in a quiet toolbar below, compact stat tiles with a tone per status.

const STATS = {
    events: { total: 12, active: 4, draft: 1, archived: 7 },
    registrations: { total: 38, pending: 3, accepted: 29, rejected: 0, waitlisted: 4, tentative: 2 }
};

// Line endings as in the repository, also on a Windows checkout (core.autocrlf)
const html = fs.readFileSync(path.join(REPO_ROOT, 'public', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const adminSection = html.slice(html.indexOf('<section id="admin-section"'), html.indexOf('id="admin-stats"'));

test('the admin header holds the main actions; „Mit KI erstellen" starts hidden', () => {
    const header = adminSection.slice(0, adminSection.indexOf('</div>\n        </div>'));
    const actions = header.match(/data-click="[^"]+"/g);
    assert.deepEqual(actions, ['data-click="showImportDiscordEventsModal"', 'data-click="createEventWithAi"', 'data-click="showCreateEvent"']);
    assert.match(header, /class="btn btn-secondary is-hidden" id="admin-create-ai" data-click="createEventWithAi"/);
    assert.match(header, /class="btn btn-accent"[^>]*data-click="showCreateEvent"/);
});

test('the admin toolbar keeps frequent destinations direct and separates tools from critical actions', () => {
    const toolbar = adminSection.slice(adminSection.indexOf('<nav class="admin-toolbar"'));
    const direct = toolbar.slice(0, toolbar.indexOf('id="admin-tools-toggle"'));
    const tools = toolbar.slice(toolbar.indexOf('id="admin-tools-menu"'), toolbar.indexOf('admin-toolbar-danger'));
    const critical = toolbar.slice(toolbar.indexOf('admin-toolbar-danger'));
    for (const route of ['management', 'members', 'insights', 'system']) {
        assert.match(direct, new RegExp(`href="#${route}"`));
    }
    assert.equal((direct.match(/<a /g) || []).length, 4);
    for (const target of ['href="#polls"', 'href="#bot-control"', 'data-click="showBotMessagesModal"', 'data-click="loadAuditLog"']) {
        assert.ok(tools.includes(target), target);
    }
    for (const action of ['showMaintenanceModal', 'showResetModal', 'activatePanicMode']) {
        assert.match(critical, new RegExp(`data-click="${action}"`));
        assert.doesNotMatch(tools, new RegExp(action));
    }
    assert.doesNotMatch(critical, /Danger Zone|PANIC BUTTON|System Reset/);
});

test('the stats render as compact tiles with a tone per status', async () => {
    const harness = await loadFrontendApp({ '/api/admin/stats': STATS });
    await harness.app.loadAdminStats();
    const markup = harness.element('admin-stats').innerHTML;
    const tiles = [...markup.matchAll(/<div class="stat-card( is-\w+)?">[\s\S]*?<div class="stat-value">(\d+)<\/div>\s*<div class="stat-label">([^<]+)<\/div>/g)]
        .map(([, tone, value, label]) => [label, Number(value), (tone || '').trim()]);
    assert.deepEqual(tiles, [
        ['Events gesamt', 12, ''],
        ['Aktive Events', 4, ''],
        ['Registrierungen', 38, ''],
        ['Ausstehend', 3, 'is-warning'],
        ['Angenommen', 29, 'is-success'],
        ['Warteliste', 4, 'is-info'],
        ['Ersatzbank', 2, 'is-muted']
    ]);
    assert.match(markup, /<div class="stat-body">/, 'value and label share one column next to the icon');
});
