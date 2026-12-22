const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadFrontendApp, frontendSources, REPO_ROOT } = require('./helpers');

const MEMBER = { id: 'u-member', username: 'member', roles: [], isAdmin: false };

test('the logout posts the CSRF token and then leaves for the start page', async () => {
    const { app, requests, location, toasts, state } = await loadFrontendApp({ '/auth/logout': { success: true } });
    state.currentUser = MEMBER;
    state.csrfToken = 'test-token';

    await app.logout();

    const call = requests.find(request => request.url === '/auth/logout');
    assert.equal(call?.method, 'POST');
    assert.equal(call.headers['X-CSRF-TOKEN'], 'test-token');
    assert.equal(location.href, '/');
    assert.deepEqual(toasts, []);
});

test('a refused logout stays on the page and says so', async () => {
    const { app, location, toasts, state } = await loadFrontendApp({});
    state.currentUser = MEMBER;

    await app.logout();

    assert.equal(location.href, undefined);
    assert.deepEqual(toasts, ['Abmelden fehlgeschlagen. Bitte lade die Seite neu und versuche es erneut.']);
});

test('a refused OAuth state gets its own German message', async () => {
    const { app } = await loadFrontendApp({});
    assert.equal(app.getErrorMessage('invalid_state'), 'Die Anmeldung ist abgelaufen oder wurde nicht in diesem Browser gestartet. Bitte melde dich erneut an.');
});

test('nothing logs out by navigating to /auth/logout any more', () => {
    const html = fs.readFileSync(path.join(REPO_ROOT, 'public', 'index.html'), 'utf8');
    const appJs = frontendSources().map(entry => entry.source).join('\n');
    assert.doesNotMatch(html, /href="\/auth\/logout"/);
    assert.doesNotMatch(appJs, /location\.href\s*=\s*'\/auth\/logout'/);
});

test('only admins see the admin link; the admin dashboard opens the member overview and bot control (W-15)', async () => {
    const { app, state, element } = await loadFrontendApp({});
    state.currentUser = MEMBER;
    app.showLoggedIn();
    assert.notEqual(element('nav-admin').style.display, 'block');

    state.currentUser = { ...MEMBER, isAdmin: true };
    app.showLoggedIn();
    assert.equal(element('nav-admin').style.display, 'block');

    app.showLoggedOut();
    assert.equal(element('nav-admin').style.display, 'none');

    const html = fs.readFileSync(path.join(REPO_ROOT, 'public', 'index.html'), 'utf8');
    assert.match(html, /<a class="btn btn-ghost btn-sm" href="#members">/);
    const tools = html.match(/<ul [^>]*id="admin-tools-menu"[^>]*>([\s\S]*?)<\/ul>/);
    assert.ok(tools, 'tools menu');
    assert.match(tools[1], /<a class="dropdown-item" href="#bot-control">/);
    assert.doesNotMatch(html, /class="nav-link" href="#members"/);
    assert.doesNotMatch(html, /class="nav-link" href="#bot-control"/);
});

test('the admin dashboard opens the evaluations; they have no navbar link (W-14)', () => {
    const html = fs.readFileSync(path.join(REPO_ROOT, 'public', 'index.html'), 'utf8');
    assert.match(html, /<a class="btn btn-ghost btn-sm" href="#insights">/);
    assert.doesNotMatch(html, /class="nav-link" href="#insights"/);
});

test('the news dialog has no "do not show again" box and leads to the page (D-13)', () => {
    const html = fs.readFileSync(path.join(REPO_ROOT, 'public', 'index.html'), 'utf8');
    assert.doesNotMatch(html, /dont-show-again|Nicht erneut anzeigen/);
    assert.match(html, /data-click="openAllNews"/);
    // Info page (design 2026-12-01): the version chip and the news tile lead to #news
    assert.match(html, /<a class="chip chip-accent chip-sm" id="info-version" href="#news"/);
    assert.match(html, /<a class="btn btn-primary btn-sm" href="#news">Alle Neuigkeiten<\/a>/);
    assert.match(html, /id="nav-info-badge"><span class="visually-hidden">Neuigkeiten ungelesen<\/span>/);
    assert.match(html, /<section id="news-section" class="app-section is-hidden">/);
});
