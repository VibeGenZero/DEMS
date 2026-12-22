const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');

const post = { id: 'ref', title: '<Start>', summary: 'Verein & Team', category: 'Feier', markdown: '<script>secret</script>',
    version: 1, pinned: true, publishedAt: '2027-01-03T19:00:00Z' };

test('community cards escape titles and summaries without exposing internal bodies or release notes', async () => {
    const { app } = await loadFrontendApp({});
    const html = app.renderPostCard(post);
    assert.match(html, /&lt;Start&gt;/);
    assert.match(html, /Verein &amp; Team/);
    assert.match(html, /#community\/ref/);
    assert.doesNotMatch(html, /secret|#news/);
});

test('opening a post never submits confirmation and a lost audience clears its details', async () => {
    const routes = { '/api/community/ref': { ...post, comments: [], reactions: {}, requiresConfirmation: true } };
    const { app, state, element, requests } = await loadFrontendApp(routes);
    state.currentUser = { id: 'm', roles: ['team'] };
    await app.showCommunity('ref');
    assert.match(element('community-feed').innerHTML, /Bestätigen/);
    assert.equal(requests.some(req => req.method !== 'GET'), false);
    state.currentUser = null;
    app.showLoggedOut();
    assert.equal(element('community-feed').innerHTML, '');
});

test('the dashboard news widget drops an in-flight response after a role change', async () => {
    let finish;
    const { app, state } = await loadFrontendApp({ '/api/community': () => new Promise(resolve => { finish = resolve; }) });
    state.currentUser = { id: 'm', roles: ['team'] };
    const loading = app.renderCommunityWidget({ signal: new AbortController().signal });
    state.currentUser.roles = [];
    finish({ items: [post] });
    assert.equal(await loading, '');
});
