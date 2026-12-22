const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');

test('directory results disappear on logout and a late response cannot restore them', async () => {
    let finish;
    const directory = { enabled: true, joined: false, members: [{ publicId: 'ref', displayName: 'Lena' }] };
    const routes = { '/api/user/directory': directory };
    const { app, state, element } = await loadFrontendApp(routes);
    state.currentUser = { id: 'm' };
    await app.showDirectory();
    assert.match(element('directory-results').innerHTML, /Lena/);
    routes['/api/user/directory'] = () => new Promise(resolve => { finish = resolve; });
    const pending = app.showDirectory();
    state.currentUser = null;
    app.showLoggedOut();
    finish(directory);
    await pending;
    assert.equal(element('directory-root').innerHTML, '');
    assert.doesNotMatch(element('directory-results')?.innerHTML || '', /Lena/);
});

test('group event links preserve the individual registration route and explain a full event', async () => {
    const { app } = await loadFrontendApp({});
    const html = app.renderGroupInvitations([{ id: 'turnier', title: '<Runde>', status: 'waitlist' }]);
    assert.match(html, /href="#event\/turnier"/);
    assert.match(html, /&lt;Runde&gt;/);
    assert.match(html, /Warteliste/);
    assert.doesNotMatch(html, /data-click="register/);
});

test('contact decisions are only offered for the current member’s part of the relationship', async () => {
    const { app } = await loadFrontendApp({});
    const contacts = state => app.renderContactControls({ id: 'pair', state }, 'profile');
    assert.match(contacts('available'), /Kontakt anfragen/);
    assert.match(contacts('outgoing'), /Zurückziehen/);
    assert.doesNotMatch(contacts('outgoing'), /Annehmen/);
    assert.match(contacts('incoming'), /Annehmen/);
    assert.match(contacts('incoming'), /Ablehnen/);
    assert.match(contacts('confirmed'), /Entfernen/);
});

test('public profile markup only renders shared fields and escapes names and tags', async () => {
    const { app } = await loadFrontendApp({});
    const html = app.renderMemberCard({
        displayName: 'Lena <img>', games: ['<img>'], description: 'Hi <script>', gamertags: '<svg>',
        stats: { total: 1301 }, username: 'secret', badges: [{ name: 'Newcomer', icon: 'bi-flower1' }]
    });
    assert.match(html, /Lena &lt;img&gt;/);
    assert.match(html, /Hi &lt;script&gt;/);
    assert.match(html, /Newcomer/);
    assert.doesNotMatch(html, /<img>|<script>|<svg>|1301|secret/);
});

test('the profile editor defaults to private and hides unearned badges and absent plugin features', async () => {
    const { app } = await loadFrontendApp({});
    const html = app.renderProfileEditor({ visibility: {}, gamertags: null }, [
        { id: 'one', name: 'Newcomer', unlocked: true }, { id: 'two', name: 'Ältester', unlocked: false }
    ], [{ id: 'banner', alt: 'Logo <b>' }]);
    assert.match(html, /Logo &lt;b&gt;/);
    assert.match(html, /Newcomer/);
    assert.doesNotMatch(html, /Ältester|Gamertag|value="members" selected/);
});
