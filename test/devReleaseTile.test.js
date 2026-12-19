/**
 * The dev panel tile „Neu in <Version>“ shows the newest release of
 * updates.json. Every release adds dev actions for its news, so a release
 * without them fails here before it ships.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');
const { releases } = require('../updates.json');

async function renderRelease(release) {
    const { app } = await loadFrontendApp({
        '/api/dev/state': { simulations: {}, services: { services: [] }, maintenance: {}, release }
    }, { devPanel: true });
    return app.RELEASE_TILES[0].render();
}

test('the newest release in updates.json has dev actions', async () => {
    const html = await renderRelease(releases[0]);
    assert.ok(html.includes(`Version ${releases[0].version} `), html);
    assert.doesNotMatch(html, /Keine Dev-Aktionen hinterlegt/);
});

test('3.9.0 opens the Spielersuche and the changed System pages', async () => {
    const html = await renderRelease(releases.find(release => release.version === '3.9.0'));
    for (const hash of ['#p/spielesuche', '#system/plugins', '#system/privacy']) {
        assert.ok(html.includes(`data-click="devOpenHash" data-hash="${hash}"`), hash);
    }
});

test('3.10.0 links the preset and appearance news to Spielersuche', async () => {
    const release = releases.find(entry => entry.version === '3.10.0');
    assert.ok(release);
    const html = await renderRelease(release);
    assert.equal(html.match(/data-hash="#p\/spielesuche"/g)?.length, release.news.length);
});
