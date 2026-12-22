const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp, httpAnswer, isHidden } = require('./helpers');

const initial = { revision: 3, mode: 'public', theme: {}, blocks: [
    { id: 'a', type: 'title', settings: { text: 'Start' }, visibility: 'public', order: 0 },
    { id: 'b', type: 'text', settings: { text: 'Hallo' }, visibility: 'members', order: 1 }
] };
const admin = { id: '1', isAdmin: true };
const root = '/api/site/editor';
const mediaId = 'c5fdc0b9-4950-45c1-8c37-94de663ce95b';

test('site editor history restores stable block order, selection and independent duplicates', async () => {
    const { app } = await loadFrontendApp({});
    const edit = app.createSiteHistory(initial);
    edit.move('b', 0);
    assert.equal(edit.content().blocks[0].id, 'b');
    edit.undo();
    assert.equal(edit.content().blocks[0].id, 'a');
    assert.equal(edit.dirty(), false);
    edit.redo();
    assert.equal(edit.content().blocks[0].id, 'b');
    edit.duplicate('b');
    const copy = edit.selected();
    assert.notEqual(copy.id, 'b');
    edit.update({ settings: { text: 'Kopie' } });
    assert.equal(edit.content().blocks[0].settings.text, 'Hallo');
    assert.equal(edit.selected().settings.text, 'Kopie');
    assert.equal(JSON.stringify(edit.content().blocks.map(block => block.order)), '[0,1,2]');
    edit.remove(copy.id);
    assert.equal(edit.content().blocks.length, 2);
    edit.undo();
    assert.equal(edit.selected().settings.text, 'Kopie');
    assert.equal(initial.blocks[0].id, 'a');
});

test('the website route requires an editor and only loads protected data for authorized users', async () => {
    for (const user of [{ id: '1', permissions: [] }, admin, { id: '2', permissions: ['site.edit'] }]) {
        const { app, state, location, requests, element } = await loadFrontendApp({
            [root + '/draft']: initial, [root + '/history']: [], [root + '/published']: initial
        });
        state.currentUser = user;
        app.syncNavigation(user);
        location.hash = '#website/editor';
        await app.handleRoute();
        const allowed = !!user.isAdmin || user.permissions.includes('site.edit');
        assert.equal(!isHidden(element('nav-website')), allowed);
        assert.equal(requests.some(req => req.url === root + '/draft'), allowed);
        if (allowed) assert.match(element('site-preview').innerHTML, /Start/);
    }
});

test('ending the session clears the editor, including requests still in flight', async () => {
    for (const waiting of [false, true]) {
        const { app, state, location, element } = await loadFrontendApp({
            [root + '/draft']: initial, [root + '/history']: [], [root + '/published']: initial
        });
        state.currentUser = admin;
        location.hash = '#website/editor';
        const loading = app.handleRoute();
        if (!waiting) {
            await loading;
            await app.runAction('siteEditText', { value: 'Nur für Redakteure' });
            assert.match(element('site-preview').innerHTML, /Redakteure/);
        }
        app.endMiniPageSession();
        await loading;
        for (const id of ['preview', 'blocks', 'properties', 'versions', 'media-list']) {
            assert.equal(element('site-' + id).innerHTML, '');
        }
        assert.ok(isHidden(element('site-workspace')));
        assert.ok(element('site-publish').disabled);
    }
});

test('the editor uses the chosen logo label and hides member-only branding in the guest preview', async () => {
    const alt = 'Stern des Teams';
    const { app, state, location, element } = await loadFrontendApp({
        [root + '/draft']: initial, [root + '/history']: [], [root + '/published']: initial,
        '/api/site/design': { assets: [{ id: mediaId, alt }] }
    });
    state.currentUser = admin;
    location.hash = '#website/editor';
    await app.handleRoute();
    await app.runAction('siteDesignPanel', element('site-design-open'));
    await app.runAction('siteDesignChoice', { value: mediaId, dataset: { field: 'logoId' } });
    const panel = element('site-preview');
    assert.match(panel.innerHTML, /alt="Stern des Teams"/);
    element('site-as-guest').checked = true;
    for (const value of ['members', 'classic']) {
        await app.runAction('siteMode', { value });
        assert.doesNotMatch(panel.innerHTML, /Stern des Teams|<img|Start|Hallo/);
        assert.match(panel.innerHTML, /Klassische Anmeldung/);
    }
});

test('network errors and stale drafts keep the edited text and preserve the original revision for retry', async () => {
    let calls = 0;
    const { app, state, element, location, requests } = await loadFrontendApp({
        [root + '/draft']: opt => {
            if (opt.method !== 'PUT') return initial;
            calls++;
            if (calls === 1) throw new Error('offline');
            if (calls === 2) return httpAnswer(409, { error: 'Neuere Fassung vorhanden.' });
            return { ...JSON.parse(opt.body), revision: 4 };
        }, [root + '/published']: initial, [root + '/history']: []
    });
    state.currentUser = admin;
    state.csrfToken = 'token';
    location.hash = '#website/editor';
    await app.handleRoute();
    await app.runAction('siteEditText', { value: '<Neu>' });
    for (let n = 0; n < 3; n++) {
        await app.runAction('siteSave', {});
        assert.match(element('site-preview').innerHTML, /&lt;Neu&gt;/);
        const write = requests.filter(req => req.method === 'PUT').at(-1);
        assert.equal(write.headers['X-CSRF-TOKEN'], 'token');
        assert.equal(JSON.parse(write.body).revision, 3);
        if (n === 1) assert.match(element('site-message').textContent, /Neuere Fassung/);
    }
    assert.equal(calls, 3);
    assert.equal(element('site-save').disabled, true);
});

test('library search and live preview use only validated ids, escaped alt text and explicit image routes', async () => {
    const { app } = await loadFrontendApp({});
    const item = { id: mediaId, alt: 'Logo <svg>', kind: 'logo', visibility: 'public', width: 300, height: 200, bytes: 1900, usage: [] };
    const catalogue = app.renderMediaItems([item], 'logo');
    assert.match(catalogue, /\/api\/site\/media\/.+\/preview/);
    assert.doesNotMatch(catalogue, /<svg>/);
    assert.doesNotMatch(app.renderMediaItems([item], 'banane'), /\/preview/);
    const block = id => ({ type: 'image', settings: { mediaId: id, alt: item.alt, kind: item.kind } });
    const output = app.renderSiteBlocks([block(mediaId), block('../private')]);
    assert.match(output, /alt="Logo &lt;svg&gt;"/);
    assert.doesNotMatch(output, /private|<svg>/);
});
