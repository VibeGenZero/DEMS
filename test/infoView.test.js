const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadFrontendApp, REPO_ROOT } = require('./helpers');

// Info page (#info) of the design 2026-12-01: three tiles and a subtle developer line
const HTML = fs.readFileSync(path.join(REPO_ROOT, 'public', 'index.html'), 'utf8');
const INFO_HTML = HTML.slice(HTML.indexOf('<section id="info-section"'), HTML.indexOf('</section>', HTML.indexOf('<section id="info-section"')));

const UPDATES = {
    version: '3.6.0',
    releases: [
        { version: '3.6.0', date: '2026-11-28', news: [{ title: 'Plugins von anderen installieren' }, { title: 'Plugin-Builder' }, { title: 'Plugin-Studio mit KI-Assistent' }] },
        { version: '3.5.0', date: '2026-11-22', news: [{ title: 'Eigene Badges für eure Community' }] }
    ]
};

const isHidden = (element) => element.style.display === 'none' || (element.style.display === '' && element.classList.contains('is-hidden'));

test('the news tile lists the titles of the newest release', async () => {
    const { app, element } = await loadFrontendApp({ '/api/updates': UPDATES });
    await app.showInfoSection();
    assert.equal(element('info-news-meta').textContent, 'v3.6.0 · 28.11.2026');
    const list = element('info-news-list').innerHTML;
    for (const { title } of UPDATES.releases[0].news) assert.ok(list.includes(title), title);
    assert.equal(list.includes('Eigene Badges'), false);
});

test('news titles are escaped', async () => {
    const { app } = await loadFrontendApp({});
    const html = app.renderInfoNews({ version: '1', date: '2026-01-01', news: [{ title: '<img src=x>' }] });
    assert.ok(html.includes('&lt;img src=x&gt;'), html);
    assert.equal(html.includes('<img'), false);
});

test('without news the tile says so', async () => {
    const { app, element } = await loadFrontendApp({});
    await app.showInfoSection();
    assert.equal(element('info-news-meta').textContent, 'Noch keine Neuigkeiten.');
});

test('the page does not animate on open', async () => {
    const { app, animations } = await loadFrontendApp({ '/api/updates': UPDATES });
    await app.showInfoSection();
    assert.deepEqual(animations, []);
});

test('my data only for logged-in members', async () => {
    const loggedOut = await loadFrontendApp({ '/api/updates': UPDATES });
    await loggedOut.app.showInfoSection();
    assert.equal(isHidden(loggedOut.element('info-mydata-area')), true);

    const member = await loadFrontendApp({ '/api/updates': UPDATES });
    member.state.currentUser = { id: 'u1' };
    await member.app.showInfoSection();
    assert.equal(isHidden(member.element('info-mydata-area')), false);
});

test('the privacy tile shows only while a policy exists', async () => {
    const none = await loadFrontendApp({});
    await none.app.loadPrivacyLinks();
    assert.equal(isHidden(none.element('info-privacy-tile')), true);

    const withPolicy = await loadFrontendApp({ '/api/privacy': { markdown: '# Datenschutz', version: 1, updatedAt: '2026-11-01T00:00:00.000Z' } });
    await withPolicy.app.loadPrivacyLinks();
    assert.equal(isHidden(withPolicy.element('info-privacy-tile')), false);
});

test('the developer line links profile and repository in a new tab', () => {
    for (const [id, href] of [['info-github-profile', 'https://github.com/Mori-Takahashi'], ['info-github-repo', 'https://github.com/VibeGenZero/DEMS']]) {
        const tag = INFO_HTML.match(new RegExp(`<a[^>]*id="${id}"[^>]*>`));
        assert.ok(tag, id);
        assert.ok(tag[0].includes(`href="${href}"`), tag[0]);
        assert.ok(tag[0].includes('target="_blank"') && tag[0].includes('rel="noopener noreferrer"'), tag[0]);
    }
    assert.ok(INFO_HTML.includes('Mori Takahashi') && INFO_HTML.includes('aka Lyonel Berzen'));
    assert.equal(INFO_HTML.includes('v2.6.0'), false);
    assert.ok(INFO_HTML.includes('href="#news"') && INFO_HTML.includes('href="#privacy"'));
});
