const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');
const { ruleTemplates } = require('../utils/automationRules');
const catalog = { channels: [{ id: 'a', name: 'Kanal' }], roles: [{ id: 'b', name: 'Verfügbar' }], events: [], plugins: [], feedback: true };

test('all rule templates have editable fields, examples, a summary and dry run button', async () => {
    const { app } = await loadFrontendApp();
    for (const { rule, example } of ruleTemplates(catalog)) {
        const html = app.renderRuleEditor({ rule, example, catalog });
        assert.match(html, /data-field="title"/);
        assert.match(html, /data-field="example.accepted"/);
        assert.match(html, /data-click="testAutomation"/);
        assert.match(html, /data-click="saveAutomation"/);
        assert.match(html, /Wenn/);
    }
});

test('missing plugin actions remain identifiable, escaped and unavailable', async () => {
    const { app } = await loadFrontendApp();
    const { rule, example } = ruleTemplates(catalog)[0];
    rule.title = '<script>';
    rule.actions = [{ kind: 'plugin', key: 'plugin:previous:action', parameters: { unsafe: '<b>' } }];
    const html = app.renderRuleEditor({ rule, example, catalog });
    assert.match(html, /nicht verfügbar/i);
    assert.match(html, /plugin:previous:action/);
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<b>|<script>/);
});
