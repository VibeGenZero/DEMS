const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp, httpAnswer, isHidden } = require('./helpers');

const member = { id: 'm', displayName: 'Ada <img>', startPage: 'home' };
const endpoint = '/api/user/dashboard';
const empty = { nextEvent: null, week: [], tasks: [] };

test('a Discord event survives login and consent once, before the personal start page', async () => {
    const { app, location, requests, element } = await loadFrontendApp({
        '/api/csrf-token': { token: 't' },
        '/auth/me': { ...member, privacyRequired: true, privacyVersion: 3 },
        '/api/privacy': { markdown: '# Datenschutz', version: 3, updatedAt: new Date().toISOString() },
        '/api/user/privacy/accept': { success: true, version: 3 },
        [endpoint]: empty
    });
    location.hash = '#events/e1';
    app.handleRoute();
    assert.equal(element('login-section').style.display, 'block');
    location.hash = '#events';
    const boot = app.finishLoading();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(element('privacy-consent-text').innerHTML, /Datenschutz/);
    assert.ok(!requests.some(({ url }) => url.startsWith('/api/events')));
    await app.runAction('acceptPrivacy', {});
    await boot;
    assert.equal(location.hash, '#event/e1');
    assert.ok(requests.some(({ url }) => url === '/api/events/e1'));
    assert.ok(!requests.some(({ url }) => url === endpoint));

    location.hash = '#events';
    app.restorePendingRoute();
    assert.equal(location.hash, '#home');
});

test('only an explicit home preference changes the default, never a direct link', async () => {
    const { app, location, state, localStorage } = await loadFrontendApp({});
    location.hash = '#events';
    for (const startPage of [undefined, 'events', 'https://example.org']) {
        state.currentUser = { ...member, startPage };
        app.restorePendingRoute();
        assert.equal(location.hash, '#events');
    }
    state.currentUser = member;
    location.hash = '#poll/p1';
    app.restorePendingRoute();
    assert.equal(location.hash, '#poll/p1');
    localStorage.setItem(app.PENDING_ROUTE_KEY, JSON.stringify({ route: 'event/e1', savedAt: 0 }));
    location.hash = '';
    app.restorePendingRoute();
    assert.equal(location.hash, '#home');
});

test('Start is protected and offers discovery when empty, including after a retry', async () => {
    let attempts = 0;
    const { app, location, state, element, requests } = await loadFrontendApp({
        [endpoint]: () => attempts++ ? empty : httpAnswer(503, {})
    });
    location.hash = '#home';
    app.showLoggedOut();
    app.handleRoute();
    assert.equal(isHidden(element('nav-home')), true);
    assert.equal(element('login-section').style.display, 'block');
    assert.equal(requests.some(({ url }) => url === endpoint), false);
    state.currentUser = member;
    app.showLoggedIn();
    await app.handleRoute();
    assert.equal(isHidden(element('nav-home')), false);
    assert.equal(isHidden(element('home-section')), false);
    assert.equal(element('home-title').textContent, 'Hallo, Ada <img>!');
    assert.match(element('home-content').innerHTML, /Wiederholen/);
    await app.runAction('retryHome', {});
    assert.equal(attempts, 2);
    assert.match(element('home-content').innerHTML, /href="#events">Events entdecken/);
});

test('Start suggests new events without repeating appointments or bookmarks, and skips empty suggestion headings', async () => {
    const event = id => ({ id, title: id, startDate: new Date(Date.now() + 60000).toISOString() });
    const nextEvent = event('raid');
    const week = [nextEvent, event('training')];
    const saved = event('coop');
    const library = { favorites: [saved], recent: [], recommendations: [...week, saved, event('open')] };
    const { app, location, state, element } = await loadFrontendApp({
        [endpoint]: { nextEvent, week, tasks: [] },
        '/api/user/event-library': () => library
    });
    location.hash = '#home';
    state.currentUser = member;
    await app.handleRoute();
    const widget = () => element('home-content').innerHTML.split('data-widget="discovery"')[1]?.split('</section>')[0];
    assert.match(widget(), /#event\/open/);
    assert.doesNotMatch(widget(), /#event\/(raid|training)/);
    assert.equal(widget().match(/#event\/coop/g)?.length, 1);
    library.recommendations = [saved];
    await app.runAction('retryHome', {});
    assert.match(widget(), /#event\/coop/);
    assert.doesNotMatch(widget(), /Vorschläge/);
    library.favorites = [];
    library.recommendations = [nextEvent];
    await app.runAction('retryHome', {});
    assert.equal(widget(), undefined);
});

test('week and tasks link to details and expired offers disappear without restarting the countdown', async () => {
    let now = Date.now();
    const nextEvent = { id: 'one', title: '<Raid>', startDate: new Date(now + 60000).toISOString() };
    const { app, location, state, element, advance, window } = await loadFrontendApp({
        [endpoint]: { nextEvent, week: [nextEvent, { ...nextEvent, id: 'two' }], tasks: [
            { type: 'offer', id: 'wait', title: '<Platz>', deadline: new Date(now + 1000).toISOString() },
            { type: 'offer', id: 'old', title: 'Alt', deadline: new Date(now).toISOString() },
            { type: 'confirm', id: 'maybe', title: 'Party', deadline: new Date(now + 2000).toISOString() },
            { type: 'poll', id: 'vote', title: 'Thema', deadline: null }
        ] }
    }, { timers: true });
    window.Date = class extends Date { static now() { return now; } };
    location.hash = '#home';
    state.currentUser = member;
    await app.handleRoute();
    const content = element('home-content').innerHTML;
    assert.match(content, /&lt;Raid&gt;/);
    assert.match(content, /href="#event\/one"/);
    assert.match(content, /href="#event\/two"/);
    assert.match(element('home-countdown').innerHTML, /countdown-digit/);
    const tasks = element('home-tasks');
    assert.match(tasks.innerHTML, /&lt;Platz&gt;/);
    assert.doesNotMatch(tasks.innerHTML, /Alt/);
    assert.match(tasks.innerHTML, /href="#event\/wait"/);
    assert.match(tasks.innerHTML, /href="#event\/maybe"/);
    assert.match(tasks.innerHTML, /href="#poll\/vote"/);
    now += 1000;
    await advance(1000);
    assert.doesNotMatch(tasks.innerHTML, /Platz/);
    assert.match(tasks.innerHTML, /Fest zusagen/);
    now += 1000;
    await advance(1000);
    assert.doesNotMatch(tasks.innerHTML, /Fest zusagen/);
    assert.match(tasks.innerHTML, /Thema/);
    assert.equal(state.countdownTimers.length, 1);
    await app.handleRoute();
    assert.equal(state.countdownTimers.length, 1);
    await app.showHomeSection();
    assert.equal(state.countdownTimers.length, 1);
    location.hash = '#info';
    app.handleRoute();
    assert.equal(state.countdownTimers.length, 0);
});

test('leaving Start aborts a pending request and ignores its late answer', async () => {
    let signal, finish;
    const { app, location, state, element } = await loadFrontendApp({
        [endpoint]: options => new Promise(resolve => { signal = options.signal; finish = resolve; })
    });
    state.currentUser = member;
    location.hash = '#home';
    const pending = app.handleRoute();
    location.hash = '#info';
    app.handleRoute();
    assert.equal(signal.aborted, true);
    const previous = element('home-content').innerHTML;
    finish(empty);
    await pending;
    assert.equal(element('home-content').innerHTML, previous);
});

test('a late optional widget never restores the old account or role-visible feed after a session change', async () => {
    for (const change of ['role', 'account']) {
        let finish;
        const { app, state, element } = await loadFrontendApp({
            [endpoint]: { ...empty, week: [{ title: 'Private Einladung', id: 'one' }], communityAssistant: true },
            '/api/community': { items: [{ id: 'news', title: 'Vertraulicher Beitrag', category: 'Intern' }] },
            '/api/user/profile': () => new Promise(resolve => { finish = resolve; })
        });
        state.currentUser = { ...member, roles: ['team'] };
        const pending = app.showHomeSection();
        await new Promise(resolve => setImmediate(resolve));
        if (change === 'role') state.currentUser.roles = [];
        else state.currentUser = { ...member, id: 'another' };
        finish({ badges: [] });
        await pending;
        assert.doesNotMatch(element('home-content').innerHTML, /Vertraulicher Beitrag|Private Einladung|Community-Assistenz/);
    }
});

test('rate limiting offers an explicit retry and a forbidden dashboard clears previous private details', async () => {
    let calls = 0;
    const { app, state, element } = await loadFrontendApp({
        [endpoint]: () => [httpAnswer(429, {}), { ...empty, week: [{ title: 'Private Einladung', id: 'one' }] },
            httpAnswer(403, { error: 'Do not echo this response' })][calls++]
    });
    state.currentUser = member;
    await app.showHomeSection();
    const content = element('home-content');
    assert.match(content.innerHTML, /Zu viele Anfragen/);
    assert.ok(content.innerHTML.includes('data-click="retryHome"'));
    assert.equal(calls, 1);
    await app.runAction('retryHome', {});
    assert.match(content.innerHTML, /Private Einladung/);
    await app.showHomeSection();
    assert.match(content.innerHTML, /keinen Zugriff/);
    assert.doesNotMatch(content.innerHTML, /Private Einladung|Do not echo/);
    assert.equal(calls, 3);
});
