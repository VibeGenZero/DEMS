const test = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');
const { managementAreas } = require('../utils/management');
const { PERMISSION_KEYS } = require('../utils/permissions');

test('management grants match the task and never open system or Discord for delegated staff', () => {
    const groups = (permissions = [], canOrganize = false) => managementAreas({ permissions, canOrganize });
    assert.deepEqual(groups(), []);
    assert.deepEqual(groups(['unknown']), []);
    assert.deepEqual(groups([], true), ['overview', 'events']);
    for (const [permission, area] of Object.entries({
        'events.manage': 'events', 'registrations.manage': 'events', 'insights.read': 'events',
        'comments.moderate': 'community', 'news.edit': 'community', 'games.manage': 'extensions',
        'site.edit': 'website', 'site.design': 'website'
    })) assert.deepEqual(groups([permission]), ['overview', area], permission);
    assert.deepEqual(groups(PERMISSION_KEYS), ['overview', 'events', 'community', 'website', 'extensions']);
    assert.deepEqual(managementAreas({ isAdmin: true }), ['overview', 'events', 'community', 'website', 'discord', 'extensions', 'system']);
});

test('the navigation hides the management entry from members and exposes only authorized areas', async () => {
    const access = { permissions: ['news.edit'], isAdmin: false, areas: ['overview', 'community'], canOrganize: false };
    const { app, state, element, location } = await loadFrontendApp({ '/api/management/access': access });
    state.currentUser = { id: 'm', isAdmin: false, permissions: [] };
    app.showLoggedIn();
    assert.equal(element('nav-admin').style.display, 'none');
    Object.assign(state.currentUser, access);
    app.showLoggedIn();
    assert.equal(element('nav-admin').style.display, 'block');
    location.hash = '#management/community';
    await app.handleRoute();
    assert.match(element('management-nav').innerHTML, /#management\/community/);
    assert.doesNotMatch(element('management-nav').innerHTML, /System|Discord/);
    assert.match(element('management-content').innerHTML, /#community\/editor/);
    assert.doesNotMatch(element('management-content').innerHTML, /#members|#system|#admin|#insights/);
    location.hash = '#management/system';
    await app.handleRoute();
    assert.equal(location.hash, '#management');
    assert.doesNotMatch(element('management-content').innerHTML, /#system/);
    app.showLoggedOut();
    assert.equal(element('management-content').innerHTML, '');
});
