const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp, httpAnswer, isHidden } = require('./helpers');

const title = { type: 'title', settings: { text: 'Willkommen <img src=x>' } };
const member = { id: 'm', isAdmin: false };

test('the public MiniPage keeps the login reachable and renders untrusted content as text', async () => {
    const { app, element } = await loadFrontendApp({ '/api/site': { mode: 'public', blocks: [
        title, { type: 'text', settings: { text: 'Ein & Zwei' } },
        { type: 'discord', settings: { url: 'https://discord.gg/example' } },
        { type: 'imprint', settings: { url: 'https://example.org/impressum' } },
        { type: 'imprint', settings: { url: 'javascript:alert(1)' } }
    ] } });
    await app.loadMiniPage();
    const card = element('login-minipage');
    assert.equal(isHidden(card), false);
    assert.equal(isHidden(element('member-minipage')), true);
    assert.match(card.innerHTML, /Willkommen &lt;img/);
    assert.match(card.innerHTML, /Ein &amp; Zwei/);
    assert.match(card.innerHTML, /Discord beitreten/);
    assert.match(card.innerHTML, /Impressum/);
    assert.doesNotMatch(card.innerHTML, /<img|javascript:/);
});

test('classic, member-only pages and network errors leave the original guest page intact', async () => {
    for (const response of [{ mode: 'classic', blocks: [] }, { mode: 'members', blocks: [title] },
        httpAnswer(500, {}), () => { throw new Error('offline'); }]) {
        const { app, element } = await loadFrontendApp({ '/api/site': response });
        await app.loadMiniPage();
        assert.equal(isHidden(element('login-minipage')), true);
        assert.equal(element('member-minipage').innerHTML, '');
    }
});

test('logout erases member contents and invalidates pending MiniPage requests', async () => {
    const { app, state, element, requests } = await loadFrontendApp({ '/api/site/member': { mode: 'members', blocks: [title] } });
    state.currentUser = { ...member, privacyRequired: true };
    await app.loadMiniPage();
    assert.equal(requests.length, 0);
    state.currentUser.privacyRequired = false;
    await app.loadMiniPage();
    assert.match(element('member-minipage').innerHTML, /Willkommen/);
    app.showLoggedOut();
    assert.equal(element('member-minipage').innerHTML, '');
    const pending = app.loadMiniPage();
    app.showLoggedOut();
    await pending;
    assert.equal(element('member-minipage').innerHTML, '');
});

test('session expiry or account deletion removes private content immediately', async () => {
    for (const action of ['showEventsSection', 'deleteUserAccount']) {
        const { app, state, element } = await loadFrontendApp({
            '/api/site/member': { mode: 'members', blocks: [title] },
            '/api/events?upcoming=1&limit=100': httpAnswer(401, {}),
            '/api/user/account': { success: true }
        });
        state.currentUser = member;
        await app.loadMiniPage();
        assert.match(element('member-minipage').innerHTML, /Willkommen/);
        await app[action]();
        assert.equal(element('member-minipage').innerHTML, '', action);
    }
});
