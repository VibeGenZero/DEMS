const { test } = require('node:test');
const assert = require('node:assert/strict');

test('an accepted place changes the live count and status without disclosing the other member or form', () => {
    const { liveEvent } = require('../utils/liveEvents');
    const event = { maxParticipants: 1, checkinCode: 'intern', status: 'active', seriesId: 'dates' };
    const accepted = { id: 'secret-id', userId: 'anna', status: 'accepted', formAnswers: { Secret: 'Antwort' } };
    const before = liveEvent('a', event, [], 'anna');
    const after = liveEvent('a', event, [accepted], 'anna');
    const other = liveEvent('a', event, [accepted], 'tom');
    assert.equal(before.currentParticipants, 0);
    assert.equal(after.currentParticipants, 1);
    assert.equal(after.myStatus, 'accepted');
    assert.equal(other.myStatus, null);
    assert.doesNotMatch(JSON.stringify([before, after, other]), /intern|anna|Antwort|secret-id/);
});

test('one registration snapshot preserves primary and accepted guest precedence and waitlist position', () => {
    const { memberRegistration } = require('../utils/liveEvents');
    const rows = [
        { id: 'pending', userId: 'pia', status: 'pending', guests: ['guest'] },
        { id: 'host', userId: 'host', status: 'accepted', guests: ['guest'], formAnswers: { Secret: 'Antwort' } },
        { id: 'one', userId: 'first', status: 'waitlisted', createdAt: '2026-01-01' },
        { id: 'two', userId: 'guest', status: 'waitlisted', createdAt: '2026-01-02' }
    ];
    assert.equal(memberRegistration(rows, 'guest').waitlistPosition.position, 2);
    const guest = memberRegistration(rows.slice(0, 3), 'guest');
    assert.equal(guest.id, 'host');
    assert.equal(guest.asGuest, true);
    assert.equal(guest.formAnswers, undefined);
    assert.deepEqual(memberRegistration(rows, 'none'), { registered: false });
});
