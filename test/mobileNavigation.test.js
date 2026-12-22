const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');
const { readCss, parseRules } = require('./cssSource');

test('phone registration, page end and toasts all reserve space for the bottom navigation and safe area', () => {
    const phone = parseRules(readCss('style.css')).filter(rule => rule.context.includes('max-width: 991.98px'));
    const values = (selector, property) => phone.filter(rule => rule.selector.includes(selector))
        .flatMap(rule => rule.declarations.filter(item => item.property === property).map(item => item.value)).join(' ');
    assert.match(values('.has-action-bar .detail-action', 'bottom'), /var\(--mobile-nav-height\)/);
    assert.match(values('body', 'padding-bottom'), /var\(--mobile-nav-height\)/);
    assert.match(values('.toast-container', 'translate'), /var\(--mobile-nav-height\)/);
    assert.match(values('data-mobile-navigation', '--mobile-nav-height'), /env\(safe-area-inset-bottom\)/);
});

test('the mobile navigation is only enabled for signed-in users', async () => {
    const { app, state, root } = await loadFrontendApp({});
    assert.notEqual(root.getAttribute('data-mobile-navigation'), 'true');
    state.currentUser = { id: 'm', isAdmin: false, displayName: 'Mia' };
    app.showLoggedIn();
    assert.equal(root.getAttribute('data-mobile-navigation'), 'true');
    app.showLoggedOut();
    assert.notEqual(root.getAttribute('data-mobile-navigation'), 'true');
});

test('More renders the remaining visible destinations including the active plugin tab, escaping labels', async () => {
    const { app } = await loadFrontendApp({});
    const items = ['home', 'events', 'profile', 'admin', 'p-art'].map(name => ({
        hash: '#' + name, label: name, section: name + '-section', visible: name !== 'admin'
    }));
    items.at(-1).label = 'Arts <b>&</b>';
    items.at(-1).group = 'Erweiterungen';
    items.at(-1).badge = '8';
    items.at(-1).hash = '#p/art';
    const html = app.mobileMenuLinks(items, 'p-art-section');
    assert.doesNotMatch(html, /#admin|#events|#home|<b>/);
    assert.match(html, /href="#profile"/);
    assert.match(html, /nav-group-title[^>]*>Erweiterungen</);
    assert.match(html, /class="badge [^"]*">8<\/span>/);
    assert.match(html, /Arts &lt;b&gt;&amp;&lt;\/b&gt;/);
    assert.match(html, /href="#p\/art"[^>]*aria-current="page"/);
});
