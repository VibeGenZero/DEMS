const { test } = require('node:test');
const assert = require('node:assert/strict');
const { dashboardSettings, dashboardPatch } = require('../utils/dashboardPreferences');
const { httpAnswer, loadFrontendApp } = require('./helpers');

const endpoint = '/api/user/dashboard/settings';
const defaults = dashboardSettings();

test('new widgets append once and unavailable widgets disappear from both lists', () => {
    const stored = { startPage: '//example.net', widgetOrder: ['week', 'removed', 'week', 'tasks'], hiddenWidgets: ['removed', 'tasks', 'tasks'] };
    const result = dashboardSettings(stored, ['tasks', 'next', 'week', 'extra']);
    assert.deepEqual(result, { startPage: 'events', widgetOrder: ['week', 'tasks', 'next', 'extra'], hiddenWidgets: ['tasks'] });
    for (const bad of [null, [], {}, { widgetOrder: [{}] }, { hiddenWidgets: [42] }, { reset: true, startPage: 'home' }]) {
        assert.equal(dashboardPatch(bad), null);
    }
    assert.deepEqual(dashboardPatch({ startPage: 'home' }), { startPage: 'home' });
    assert.deepEqual(dashboardPatch({ reset: true }), defaults);
});

test('a failed save restores the current start destination and visible widgets', async () => {
    const { app, state, element, toasts } = await loadFrontendApp({ [endpoint]: httpAnswer(500, {}) });
    state.currentUser = { id: 'm', ...defaults };
    app.showDashboardSettings();
    const start = element('dashboard-start');
    start.value = 'home';
    await app.runAction('setDashboardStart', start);
    assert.equal(start.value, 'events');
    await app.runAction('toggleDashboardWidget', { dataset: { widget: 'week' }, checked: false });
    assert.deepEqual(state.currentUser.hiddenWidgets, []);
    assert.match(toasts.at(-1), /nicht gespeichert/);
    assert.equal(element('dashboard-save-status')?.textContent, 'Bisherige Auswahl beibehalten.');
});

test('keyboard reordering saves the new list with CSRF and leaves the other fields alone', async () => {
    const { app, state, requests, element, toasts } = await loadFrontendApp({
        [endpoint]: options => ({ ...defaults, ...JSON.parse(options.body) })
    });
    state.currentUser = { id: 'm', ...defaults };
    state.csrfToken = 'token';
    app.showDashboardSettings();
    await app.runAction('moveDashboardWidget', { dataset: { widget: 'tasks', step: '-1' } });
    const [save] = requests;
    assert.equal(save.headers['X-CSRF-TOKEN'], 'token');
    assert.deepEqual(JSON.parse(save.body), { widgetOrder: ['tasks', 'next', ...defaults.widgetOrder.slice(2)] });
    assert.equal(state.currentUser.widgetOrder[0], 'tasks');
    assert.equal(state.currentUser.id, 'm');
    assert.deepEqual(toasts, [], 'a floating confirmation would cover the next drop target');
    assert.equal(element('dashboard-save-status')?.textContent, 'Startseite gespeichert.');
    assert.match(element('dashboard-widgets').innerHTML, /draggable="true"/);
});

test('dashboard renders only enabled widgets in saved order including escaped profile badges', async () => {
    const { app, state, element, location } = await loadFrontendApp({
        '/api/user/dashboard': { nextEvent: { title: 'Secret', id: 'x', startDate: '2099-01-01' }, tasks: [], week: [] },
        '/api/user/profile': { badges: [{ name: '<MVP>', unlocked: true }] },
        '/api/user/event-library': { favorites: [], recommendations: [{ id: 'm', title: '<Runde>', reason: 'Sport' }] },
        '/api/community': { items: [{ id: 'post', title: '<Info>', category: 'News' }] }
    });
    state.currentUser = { id: 'm', widgetOrder: ['badges', 'week', 'week', 'gone'], hiddenWidgets: ['next'] };
    location.hash = '#home';
    await app.handleRoute();
    const html = element('home-content').innerHTML;
    assert.doesNotMatch(html, /Secret|gone/);
    assert.equal(state.countdownTimers.length, 0);
    assert.deepEqual([...html.matchAll(/data-widget="([^"]+)"/g)].map(([,id]) => id), ['badges', 'week', ...defaults.widgetOrder.filter(id => !['badges', 'week', 'next'].includes(id))]);
    assert.match(html, /&lt;MVP&gt;/);
    assert.match(html, /&lt;Runde&gt;/);
});

test('a disabled plugin widget keeps its place and visibility while core widgets are reordered', () => {
    const { preserveDormantWidgets } = require('../utils/dashboardPreferences');
    const inactive = 'plugin:demo:next';
    const old = { widgetOrder: ['week', inactive, 'tasks'], hiddenWidgets: [inactive] };
    const updated = preserveDormantWidgets(old, { widgetOrder: ['tasks', 'week'], hiddenWidgets: [] }, ['tasks', 'week']);
    assert.deepEqual(updated, { widgetOrder: ['tasks', inactive, 'week'], hiddenWidgets: [inactive] });
    assert.deepEqual(dashboardSettings(updated, ['tasks', 'week', inactive]), { ...updated, startPage: 'events' });
});
