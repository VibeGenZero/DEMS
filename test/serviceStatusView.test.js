const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp, httpAnswer } = require('./helpers');

// Service status in the page (public/js/core/service-status.js, public/js/admin/system-services.js)
const MESSAGES = {
    discordLogin: 'Die Anmeldung über Discord ist gerade gestört.',
    discordApi: 'Discord antwortet gerade nicht zuverlässig.',
    bot: 'Der Discord-Bot ist gerade nicht erreichbar.'
};

function publicStatus(states) {
    return {
        overall: 'down',
        services: Object.entries(states).map(([id, state]) => ({
            id, label: id, state, message: state === 'down' || state === 'degraded' ? MESSAGES[id] : ''
        }))
    };
}

// Hidden the way the page decides it: display none, or the start state .is-hidden
const hidden = (element) => element.style.display === 'none' || (element.style.display === '' && element.classList.contains('is-hidden'));

test('the login page names the Discord problem, the API first', async () => {
    const status = publicStatus({ discordLogin: 'down', discordApi: 'down', bot: 'ok' });
    const { app, element } = await loadFrontendApp({ '/api/status': status });
    await app.refreshServiceStatus();
    assert.equal(hidden(element('login-service-notice')), false);
    assert.equal(element('login-service-notice-text').textContent, MESSAGES.discordApi);
    // Nobody is logged in: no banner
    assert.equal(hidden(element('service-status-banner')), true);
});

test('only the login affected: its own message; nothing wrong: no notice', async () => {
    const { app } = await loadFrontendApp({});
    const loginOnly = app.problemsOf(publicStatus({ discordLogin: 'degraded', discordApi: 'ok' }));
    assert.equal(app.loginNotice(loginOnly), MESSAGES.discordLogin);
    assert.equal(app.loginNotice(app.problemsOf(publicStatus({ discordLogin: 'ok', bot: 'down' }))), '');
    assert.deepEqual(app.problemsOf(publicStatus({ discordLogin: 'ok', discordApi: 'unknown' })), []);
});

test('logged-in members see each problem once; the login message is left out when the API is the cause', async () => {
    const status = publicStatus({ discordLogin: 'down', discordApi: 'down', bot: 'down' });
    const { app, element, state } = await loadFrontendApp({ '/api/status': status });
    state.currentUser = { id: 'm', isAdmin: false };
    await app.refreshServiceStatus();
    const text = element('service-status-banner-text').innerHTML;
    assert.equal(hidden(element('service-status-banner')), false);
    assert.ok(text.includes(MESSAGES.discordApi));
    assert.ok(text.includes(MESSAGES.bot));
    assert.equal(text.includes(MESSAGES.discordLogin), false);
    // Only admins get the link to the details
    assert.equal(text.includes('#system'), false);
});

test('admins get the link to System › Übersicht', async () => {
    const { app, element, state } = await loadFrontendApp({ '/api/status': publicStatus({ bot: 'down' }) });
    state.currentUser = { id: 'a', isAdmin: true };
    await app.refreshServiceStatus();
    assert.match(element('service-status-banner-text').innerHTML, /href="#system"/);
});

test('"Ausblenden" holds until a different problem appears', async () => {
    let status = publicStatus({ bot: 'down' });
    const { app, element, state } = await loadFrontendApp({ '/api/status': () => status });
    state.currentUser = { id: 'm', isAdmin: false };
    await app.refreshServiceStatus();
    await app.runAction('dismissServiceBanner', {});
    assert.equal(hidden(element('service-status-banner')), true);

    await app.refreshServiceStatus();
    assert.equal(hidden(element('service-status-banner')), true);

    status = publicStatus({ bot: 'down', discordApi: 'degraded' });
    await app.refreshServiceStatus();
    assert.equal(hidden(element('service-status-banner')), false);
});

test('a failed status request keeps the page as it is', async () => {
    const { app, element, toasts } = await loadFrontendApp({ '/api/status': httpAnswer(500, { error: 'x' }) });
    await app.refreshServiceStatus();
    assert.equal(hidden(element('login-service-notice')), true);
    assert.equal(toasts.length, 0);
});

const ADMIN_STATUS = {
    overall: 'down',
    checkedAt: '2026-12-14T10:00:00.000Z',
    services: [
        { id: 'discordApi', label: 'Discord-API', state: 'down', detail: 'HTTP 503', since: '2026-12-14T09:55:00.000Z', checkedAt: '2026-12-14T10:00:00.000Z', latencyMs: 120 },
        { id: 'bot', label: 'Discord-Bot', state: 'off', detail: 'Kein Bot-Token eingerichtet', since: null, checkedAt: null, latencyMs: null },
        { id: 'ai', label: 'KI<b>', state: 'ok', detail: 'Mock', since: '2026-12-14T09:00:00.000Z', checkedAt: '2026-12-14T10:00:00.000Z', latencyMs: null }
    ]
};

test('the admin card shows a chip, detail and "seit" per service, escaped', async () => {
    const { app } = await loadFrontendApp({});
    const html = app.serviceRowsHtml(ADMIN_STATUS);
    assert.match(html, /data-service="discordApi"[\s\S]*HTTP 503 · seit [^<]+ · 120 ms[\s\S]*chip-danger">gestört/);
    assert.match(html, /Kein Bot-Token eingerichtet<\/small><\/span>\s*<span class="chip chip-sm">nicht eingerichtet/);
    assert.ok(html.includes('KI&lt;b&gt;'));
    assert.match(html, /chip-success">in Ordnung/);
});

test('"Jetzt prüfen" posts with the CSRF token and redraws the card', async () => {
    const harness = await loadFrontendApp({
        '/api/admin/system/service-status/check': () => ADMIN_STATUS,
        '/api/status': publicStatus({ discordApi: 'down' })
    });
    harness.state.csrfToken = 'token-1';
    await harness.app.runAction('checkServicesNow', {});
    const post = harness.requests.find(request => request.url === '/api/admin/system/service-status/check');
    assert.equal(post.method, 'POST');
    assert.equal(post.headers['X-CSRF-TOKEN'], 'token-1');
    assert.match(harness.element('system-service-list').innerHTML, /data-service="discordApi"/);
    assert.match(harness.element('system-service-checked').textContent, /^Zuletzt geprüft: /);
    assert.equal(harness.element('system-service-check').disabled, false);
});
