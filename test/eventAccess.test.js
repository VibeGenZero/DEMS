const { test } = require('node:test');
const assert = require('node:assert/strict');

test('an edit grant belongs to one event, never its series, and cannot grant roles or registrations', () => {
    const { canManageEvent } = require('../utils/eventAccess');
    const member = { id: 'm' };
    const first = { seriesId: 's', coOrganizers: [{ userId: 'm', edit: true, registrations: false }] };
    assert.equal(canManageEvent(member, first, 'edit'), true);
    for (const right of ['registrations', 'assign', 'unknown', '__proto__']) assert.equal(canManageEvent(member, first, right), false);
    assert.equal(canManageEvent(member, { seriesId: 's' }, 'edit'), false);
    assert.equal(canManageEvent({ ...member, permissions: ['events.manage'] }, {}, 'edit'), true);
    assert.equal(canManageEvent({ ...member, permissions: ['events.manage'] }, {}, 'assign'), false);
    assert.equal(canManageEvent({ ...member, permissions: ['registrations.manage'] }, {}, 'registrations'), true);
    assert.equal(canManageEvent(null, first, 'edit'), false);
    assert.equal(canManageEvent(member, { coOrganizers: [{ userId: 'm', edit: 'false' }] }, 'edit'), false);
});
