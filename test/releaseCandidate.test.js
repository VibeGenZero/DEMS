const test = require('node:test');
const assert = require('node:assert/strict');
const { releaseNotes } = require('../scripts/release');
const { loadFrontendApp } = require('./helpers');
const updates = require('../updates.json');

test('beta 2 keeps the previous beta pinned and includes every shortcut and the beta images', async () => {
    const index = updates.releases.findIndex(item => item.version === '4.0.0-beta.2');
    assert.ok(index >= 0);
    const release = updates.releases[index];
    assert.equal(updates.releases[index + 1].version, '4.0.0-beta.1');
    const notes = releaseNotes({ updates, version: release.version, images: ['moritakahashi/dems'] });
    assert.ok(notes.includes('docker pull moritakahashi/dems:4.0.0-beta.2'));
    assert.ok(notes.includes('docker pull moritakahashi/dems:beta'));
    assert.doesNotMatch(notes, /dems:latest/);
    const { app } = await loadFrontendApp({
        '/api/dev/state': { simulations: {}, services: { services: [] }, maintenance: {}, release }
    }, { devPanel: true });
    const actions = await app.RELEASE_TILES[0].render();
    const shortcuts = ['spielesuche', 'support-tickets', 'event-submissions', 'event-feedback', 'custom-design'];
    assert.equal(release.news.length, shortcuts.length);
    for (const [i, id] of shortcuts.entries()) {
        assert.ok(actions.includes('data-hash="#p/' + id + '"'));
        assert.ok(notes.includes(release.news[i].title));
    }
});

test('the 4.0 release in updates.json drives the dialog, GitHub notes and developer panel', async () => {
    const reference = require('../docs/releases/4.0.0-news.de.json');
    const index = updates.releases.findIndex(item => item.version === '4.0.0-beta.1');
    assert.ok(index >= 0, 'keep the DEMS 4.0 beta 1 release in the update history');
    const release = updates.releases[index];
    assert.equal(updates.releases[index + 1].version, '3.10.0');
    assert.equal(release.version, reference.version);
    assert.deepEqual(release.news, reference.news);
    assert.equal(release.news.length, 5);
    const highlights = release.news.filter(entry => entry.highlight === true);
    assert.equal(highlights.length, 3);
    const notes = releaseNotes({ updates, version: release.version, images: ['example/dems'] });
    assert.ok(notes.includes('docker pull example/dems:4.0.0-beta.1'));
    assert.ok(notes.includes('docker pull example/dems:beta'));
    assert.doesNotMatch(notes, /example\/dems:latest/);
    const { app } = await loadFrontendApp({
        '/api/dev/state': { simulations: {}, services: { services: [] }, maintenance: {}, release }
    }, { devPanel: true });
    const normalized = app.normalizeReleases(updates);
    assert.equal(normalized.releases.length, updates.releases.length);
    const popup = app.popupEntries(normalized.releases[index]);
    assert.deepEqual(Array.from(popup, entry => entry.title), highlights.map(entry => entry.title));
    const html = app.renderNewsPopup(popup);
    const actions = await app.RELEASE_TILES[0].render();
    for (const entry of release.news) {
        assert.ok(notes.includes(entry.title));
        assert.ok(notes.includes(entry.content));
        assert.equal(html.includes(entry.title), Boolean(entry.highlight));
    }
    assert.doesNotMatch(notes, /Geburtstags|Turnierbaum|Gewinnspiel|Support-Ticket|Gameserverstatus|Streaming-Plugin|4\.x/);
    for (const hash of ['#home', '#website/editor', '#event-management', '#profile', '#management']) {
        assert.ok(actions.includes('data-hash="' + hash + '"'), hash);
    }
    assert.doesNotMatch(actions, /Keine Dev-Aktionen/);
});
