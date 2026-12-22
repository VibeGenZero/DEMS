const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp, isHidden } = require('./helpers');

const game = { id: 'a', title: 'Spieleabend', startDate: '2099-12-01T10:00:00Z', shareUrl: 'https://dems.test/#event/a', location: { text: 'Hamburg' } };
const second = { id: 'b', title: 'Probe', shareUrl: 'https://dems.test/#event/b' };

test('offers replace the action, moving to another event clears the old countdown, location, anchors and discussion', async () => {
    const { app, state, element } = await loadFrontendApp({
        '/api/events/a': game, '/api/events/a/my-registration': { registered: true, status: 'offered' },
        '/api/events/a/participants': { participants: [], total: 0 }, '/api/events/a/comments': [{ text: 'Alt', userName: 'Test' }],
        '/api/events/b': second, '/api/events/b/my-registration': { registered: false },
        '/api/events/b/participants': { participants: [], total: 0 }, '/api/events/b/comments': []
    });
    state.currentUser = { id: 'm', roles: [] };
    await app.showEventDetail('a');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(isHidden(element('detail-offer')), false);
    assert.ok(isHidden(element('register-btn')) && isHidden(element('waitlist-btn')));
    assert.match(element('comments-section').innerHTML, /Alt/);
    await app.runAction('jumpEventArea', { dataset: { target: 'comments-section' } });
    assert.ok(element('comments-section').calls.some(call => call[0] === 'focus'));
    await app.showEventDetail('b');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(element('detail-countdown-area').innerHTML, '');
    assert.equal(state.countdownTimers.length, 0);
    assert.ok(isHidden(element('sidebar-location-row')));
    assert.ok(isHidden(element('detail-offer')));
    assert.doesNotMatch(element('comments-section').innerHTML, /Alt/);
});
