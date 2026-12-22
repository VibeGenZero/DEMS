const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp, httpAnswer, isHidden } = require('./helpers');

const url = '/api/user/notifications';
const item = {
    id: 'notice', type: 'registration', message: '<img> bestätigt', target: { type: 'event', id: 'one' },
    readAt: null, createdAt: '2026-10-25T13:00:00.000Z'
};
async function openInbox(routes, options) {
    const app = await loadFrontendApp(routes, options);
    app.state.currentUser = { id: 'u' };
    app.state.csrfToken = 'csrf';
    app.location.hash = '#inbox';
    await app.app.handleRoute();
    return app;
}

test('the inbox escapes its messages, reads just displayed IDs and clears the bell on logout', async () => {
    const { app, requests, element } = await openInbox({
        [url]: { items: [item], unread: 2, next: null },
        [url + '/read']: { changed: 1 }
    });
    assert.match(element('inbox-list').innerHTML, /&lt;img&gt; bestätigt/);
    assert.equal(element('inbox-count').textContent, '2');
    await app.runAction('readInboxPage', {});
    const read = requests.find(entry => entry.method === 'PUT');
    assert.equal(read.headers['X-CSRF-TOKEN'], 'csrf');
    assert.deepEqual(JSON.parse(read.body), { ids: ['notice'] });
    assert.equal(element('inbox-count').textContent, '1');
    assert.doesNotMatch(element('inbox-list').innerHTML, /data-click="readInboxItem"/);
    app.showLoggedOut();
    assert.equal(element('inbox-list').innerHTML, '');
    assert.equal(element('inbox-count').textContent, '');
    assert.equal(isHidden(element('nav-inbox')), true);
});

test('missing targets do not navigate and cancelling deletion keeps the message', async () => {
    const { app, requests, location, toasts } = await openInbox({
        [url]: { items: [item], unread: 1, next: null },
        [url + '/notice/target']: httpAnswer(404, {})
    }, { confirm: false });
    const button = { dataset: { notice: 'notice' } };
    await app.runAction('openInboxTarget', button);
    assert.equal(location.hash, '#inbox');
    assert.match(toasts.at(-1), /nicht mehr verfügbar/);
    await app.runAction('deleteInboxItem', button);
    assert.equal(requests.some(entry => entry.method === 'DELETE'), false);
});

test('the inbox ignores a late answer after logout', async () => {
    let finish;
    const { app, state, element } = await loadFrontendApp({ [url + '?limit=1']: () => new Promise(resolve => { finish = resolve; }) });
    state.currentUser = { id: 'u' };
    const loading = app.refreshInboxCount();
    app.showLoggedOut();
    finish({ unread: 100, items: [item] });
    await loading;
    assert.equal(element('inbox-count').textContent, '');
});
