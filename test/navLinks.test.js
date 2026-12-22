const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const vm = require('vm');
const { loadFrontendApp, loadFrontendModules, REPO_ROOT, isHidden } = require('./helpers');

const ROUTER_FILE = path.join(REPO_ROOT, 'public', 'js', 'core', 'router.js');
const MEMBER = { id: 'm', displayName: 'Mia', isAdmin: false };

test('switching to the sidebar and collapsing it persists across login and reload', async () => {
    const first = await loadFrontendApp({});
    first.state.currentUser = MEMBER;
    first.app.showLoggedIn();
    assert.equal(first.root.getAttribute('data-navigation'), 'classic');
    await first.app.runAction('setNavigationChoice', { value: 'sidebar' });
    await first.app.runAction('toggleSidebar', {});
    assert.equal(first.root.getAttribute('data-navigation'), 'sidebar');
    const storage = {
        dems_navigation: first.localStorage.getItem('dems_navigation'),
        dems_sidebar_collapsed: first.localStorage.getItem('dems_sidebar_collapsed')
    };
    const next = await loadFrontendApp({}, { storage });
    next.state.currentUser = MEMBER;
    next.app.showLoggedIn();
    assert.equal(next.root.getAttribute('data-navigation'), 'sidebar');
    assert.equal(next.element('navigation-choice').value, 'sidebar');
    assert.equal(next.element('sidebar-toggle').getAttribute('aria-expanded'), 'false');
    next.app.showLoggedOut();
    assert.equal(next.root.getAttribute('data-navigation'), 'classic');
    assert.equal(isHidden(next.element('nav-events')), true);
});

test('invalid and unavailable storage keep classic navigation usable', async () => {
    for (const storage of ['throws', { dems_navigation: '???', dems_sidebar_collapsed: '???' }]) {
        const { app, state, root, element } = await loadFrontendApp({}, { storage });
        state.currentUser = MEMBER;
        app.showLoggedIn();
        assert.equal(root.getAttribute('data-navigation'), 'classic');
        app.setNavigationChoice('sidebar');
        assert.equal(root.getAttribute('data-navigation'), 'sidebar');
        assert.equal(element('sidebar-toggle').getAttribute('aria-expanded'), 'true');
        app.setNavigationChoice('???');
        assert.equal(root.getAttribute('data-navigation'), 'classic');
    }
});

test('a permission refresh keeps this page’s sidebar choice if the browser blocks storage', async () => {
    const { app, state, root, element } = await loadFrontendApp({}, { storage: 'throws' });
    state.currentUser = MEMBER;
    app.showLoggedIn();
    app.setNavigationChoice('sidebar');
    await app.runAction('toggleSidebar', {});
    state.currentUser = { ...MEMBER, permissions: ['news.edit'] };
    app.showLoggedIn();
    assert.equal(root.getAttribute('data-navigation'), 'sidebar');
    assert.equal(element('sidebar-toggle').getAttribute('aria-expanded'), 'false');
    app.showLoggedOut();
    assert.equal(root.getAttribute('data-navigation'), 'classic');
});

test('old Discord links land on the event and mark the events parent', async () => {
    const { app, state, location, requests } = await loadFrontendApp({
        '/api/events/e1': { id: 'e1', title: 'Gemeinsamer Abend', accessMode: 'open', formFields: [] },
        '/api/events/e1/my-registration': { registered: false },
        '/api/events/e1/participants': { participants: [], total: 0 },
        '/api/events/e1/comments': []
    });
    state.currentUser = MEMBER;
    location.hash = '#events/e1';
    await app.handleRoute();
    assert.equal(location.hash, '#event/e1');
    assert.ok(requests.some(entry => entry.url === '/api/events/e1'));
    assert.equal(app.navigationSection('event', 'e1'), 'events-section');
    assert.equal(app.navigationSection('poll', 'p1'), 'polls-section');
    assert.equal(app.navigationSection('event-editor', 'new'), 'admin-section');
    assert.equal(app.navigationSection('p', 'ideas'), 'p-ideas-section');
});

/**
 * Link double with a class list and a data-section attribute.
 */
function fakeLink(section, classes) {
    const set = new Set(classes);
    return {
        classes: set,
        classList: { add: (name) => set.add(name), remove: (name) => set.delete(name) },
        getAttribute: (name) => (name === 'data-section' ? section : null)
    };
}

// The tabs component (.nav.nav-pills) uses .nav-link too; a route change must
// only touch the links of the navbar
test('a route change marks the navbar link of the page and leaves tab links alone', async () => {
    const eventsLink = fakeLink('events-section', []);
    const profileLink = fakeLink('profile-section', ['active']);
    const tabLink = fakeLink(null, ['active']);
    const noop = () => {};
    const storage = { getItem: () => null, setItem: noop, removeItem: noop };
    const document = {
        getElementById: () => ({ style: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false } }),
        addEventListener: noop,
        querySelector: () => null,
        // Answers like a page with a navbar and one tab outside of it
        querySelectorAll: (selector) => {
            if (selector === '#main-navbar .nav-link') return [eventsLink, profileLink];
            if (selector === '.nav-link') return [eventsLink, profileLink, tabLink];
            return [];
        }
    };
    const context = vm.createContext({
        document, console, location: { hash: '#events', search: '' }, history: { replaceState: noop, pushState: noop },
        localStorage: storage, sessionStorage: storage,
        setTimeout: noop, clearTimeout: noop, setInterval: () => 0, clearInterval: noop
    });
    context.window = context;
    const router = (await loadFrontendModules(ROUTER_FILE, context)).get('router.js');

    router.handleRoute();

    assert.deepEqual([...eventsLink.classes], ['active']);
    assert.deepEqual([...profileLink.classes], []);
    assert.deepEqual([...tabLink.classes], ['active'], 'the tab lost its active class');
});

// Member list, member detail and bot control belong to the admin area
test('member list, member detail and bot control mark the navbar link of the admin area', async () => {
    for (const hash of ['#members', '#member/200000000000000011', '#bot-control']) {
        const adminLink = fakeLink('admin-section', []);
        const eventsLink = fakeLink('events-section', ['active']);
        const noop = () => {};
        const storage = { getItem: () => null, setItem: noop, removeItem: noop };
        const document = {
            getElementById: () => ({ style: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false } }),
            addEventListener: noop,
            querySelector: () => null,
            querySelectorAll: (selector) => (selector === '#main-navbar .nav-link' ? [adminLink, eventsLink] : [])
        };
        const context = vm.createContext({
            document, console, location: { hash, search: '' }, history: { replaceState: noop, pushState: noop },
            localStorage: storage, sessionStorage: storage,
            setTimeout: noop, clearTimeout: noop, setInterval: () => 0, clearInterval: noop
        });
        context.window = context;
        const router = (await loadFrontendModules(ROUTER_FILE, context)).get('router.js');

        router.handleRoute();

        assert.deepEqual([...adminLink.classes], ['active'], hash);
        assert.deepEqual([...eventsLink.classes], [], hash);
    }
});

// The evaluations page has no link of its own; it belongs to the admin area (W-14)
test('the evaluations page marks the navbar link of the admin area', async () => {
    const adminLink = fakeLink('admin-section', []);
    const eventsLink = fakeLink('events-section', ['active']);
    const noop = () => {};
    const storage = { getItem: () => null, setItem: noop, removeItem: noop };
    const document = {
        getElementById: () => ({ style: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false } }),
        addEventListener: noop,
        querySelector: () => null,
        querySelectorAll: (selector) => (selector === '#main-navbar .nav-link' ? [adminLink, eventsLink] : [])
    };
    const context = vm.createContext({
        document, console, location: { hash: '#insights', search: '' }, history: { replaceState: noop, pushState: noop },
        localStorage: storage, sessionStorage: storage,
        setTimeout: noop, clearTimeout: noop, setInterval: () => 0, clearInterval: noop
    });
    context.window = context;
    const router = (await loadFrontendModules(ROUTER_FILE, context)).get('router.js');

    router.handleRoute();

    assert.deepEqual([...adminLink.classes], ['active']);
    assert.deepEqual([...eventsLink.classes], []);
});

// The release notes belong to the info area (D-13)
test('the news page marks the navbar link of the info page', async () => {
    const infoLink = fakeLink('info-section', []);
    const eventsLink = fakeLink('events-section', ['active']);
    const noop = () => {};
    const storage = { getItem: () => null, setItem: noop, removeItem: noop };
    const document = {
        getElementById: () => ({ style: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false }, innerHTML: '' }),
        addEventListener: noop,
        querySelector: () => null,
        querySelectorAll: (selector) => (selector === '#main-navbar .nav-link' ? [infoLink, eventsLink] : [])
    };
    const context = vm.createContext({
        document, console, location: { hash: '#news', search: '' }, history: { replaceState: noop, pushState: noop },
        localStorage: storage, sessionStorage: storage,
        fetch: () => Promise.resolve({ ok: false, json: async () => ({}) }),
        setTimeout: noop, clearTimeout: noop, setInterval: () => 0, clearInterval: noop
    });
    context.window = context;
    const router = (await loadFrontendModules(ROUTER_FILE, context)).get('router.js');

    router.handleRoute();

    assert.deepEqual([...infoLink.classes], ['active']);
    assert.deepEqual([...eventsLink.classes], []);
});
