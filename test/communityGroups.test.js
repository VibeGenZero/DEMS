const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');
process.env.SQLITE_PATH = path.join(createTempDir('group-tests'), 'db.sqlite');
delete process.env.DATABASE_URL;
delete process.env.PGHOST;
const { invitationStatus } = require('../utils/groupInvitations');

test('group event links check deadlines, Discord roles, guests, slot and waitlist capacity separately', () => {
    const event = { status: 'active', accessMode: 'role-required', requiredRoles: ['guild'], maxParticipants: 2,
        startDate: '2031-12-20T20:00:00Z' };
    const user = { id: 'm', roles: ['guild'] };
    const now = new Date('2031-12-20T18:00:00Z');
    const checked = (fields, rows = []) => invitationStatus({ ...event, ...fields }, rows, user, now);
    assert.equal(checked({}), 'open');
    assert.equal(checked({ requiredRoles: ['other'] }), null);
    assert.equal(checked({ registrationDeadline: now.toISOString() }), null);
    assert.equal(checked({ status: 'archived' }), null);
    assert.equal(checked({}, [{ userId: 'm', status: 'accepted' }]), null);
    assert.equal(checked({}, [{ userId: 'host', status: 'accepted', guests: ['m'] }]), null);
    assert.equal(checked({}, [{ userId: 'host', status: 'accepted', guests: ['g'] }]), 'waitlist');
    assert.equal(checked({ slots: [{ id: 'a', capacity: 1 }] }, [{ slotId: 'a', status: 'offered' }]), 'waitlist');
});
