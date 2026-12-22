const test = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');

test('German appointment counts have distinct zero, one and several forms independent of the browser', async () => {
    const { app, window } = await loadFrontendApp();
    window.navigator = { language: 'en-US' };
    assert.equal(app.uiText('week.count', { count: 0 }), 'Keine Termine');
    assert.equal(app.uiText('week.count', { count: 1 }), '1 Termin');
    assert.equal(app.uiText('week.count', { count: 2 }), '2 Termine');
    assert.equal(app.uiText('week.count', { count: 1200 }), '1.200 Termine');
    assert.equal(app.uiText('nav.polls'), 'Abstimmungen');
    assert.equal(app.uiText('home.greeting', { name: 'Ada {{name}} $&' }), 'Hallo, Ada {{name}} $&!');
    for (const key of ['not.translated', '__proto__', 'constructor', null]) {
        assert.equal(app.uiText(key), 'Keine Angabe');
    }
    assert.equal(app.uiText('home.greeting'), 'Hallo, Keine Angabe!');
});

test('date and relative-time copy keep the time zone separate from the German locale', async () => {
    const { app } = await loadFrontendApp();
    const day = new Date('2026-03-29T22:30Z');
    const parts = { day: '2-digit', month: '2-digit', year: 'numeric' };
    assert.equal(app.uiDate(day, parts, 'UTC'), '29.03.2026');
    assert.equal(app.uiDate(day, parts, 'Europe/Berlin'), '30.03.2026');
    assert.equal(app.uiDate(new Date(NaN), parts), 'Keine Angabe');
    assert.equal(app.relativeDays(-1), 'Gestern');
    assert.equal(app.relativeDays(2), 'in 2 Tagen');
    assert.equal(app.relativeDays(-15), 'vor 15 Tagen');
    assert.equal(app.relativeDays(15), 'in 2 Wochen');
});

test('the dashboard uses text for names and escapes dynamic content in its weekly list', async () => {
    const { app, state, element } = await loadFrontendApp({
        '/api/user/dashboard': { week: [{ title: '1 <img> & 2', startDate: '2026-03-29T22:30Z', id: 'one' }], tasks: [] }
    });
    state.currentUser = { id: 'test', displayName: '<img> {name}' };
    await app.showHomeSection();
    assert.equal(element('home-title').textContent, 'Hallo, <img> {name}!');
    const html = element('home-content').innerHTML;
    assert.match(html, /1 Termin\b/);
    assert.match(html, /1 &lt;img&gt; &amp; 2/);
    assert.doesNotMatch(html, /<img>/);
});
