const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(createTempDir('requirements'), 'events.sqlite');
require('../bot');
const { db, doc, setDoc, getDocs, collection } = require('../firebaseAdmin');
const { checkRegistrationConditions } = require('../bot/registration');
const { registerUserForEvent } = require('../utils/registrationService');
const { eligibilityError, requirementsValid } = require('../utils/eventRequirements');
const requirements = { allRoles: ['member', 'play'], anyRoles: ['bot', 'raid'], attended: ['past'] };
const event = { title: 'Runde', status: 'active', startDate: '2098-01-01', requirements };
const roles = ['member', 'play', 'raid'];
const user = { id: 'm', roles };
const prior = { status: 'archived', title: 'Vertraulicher Einsatz' };

test('roles do not turn a waitlist place into attendance, and the same decision applies to Discord and web', async () => {
    await setDoc(doc(db, 'events', 'past'), prior);
    await setDoc(doc(db, 'events', 'future'), event);
    const ref = doc(db, 'registrations', 'past-member');
    const registration = { eventId: 'past', userId: 'm', status: 'waitlisted', checkedIn: true };
    await setDoc(ref, registration);
    const discord = () => checkRegistrationConditions({ event, eventId: 'future', userId: 'm', roleIds: roles });
    const answer = await discord();
    assert.match(answer, /Teilnahme/);
    assert.doesNotMatch(answer, /Vertraulicher|past/);
    const web = await registerUserForEvent({ eventId: 'future', user, formAnswers: {}, guests: [], source: 'web' });
    assert.equal(web.error, answer);
    assert.equal((await getDocs(collection(db, 'registrations'))).docs.length, 1);
    await setDoc(ref, { ...registration, status: 'accepted', checkedIn: false });
    assert.equal(await discord(), answer);
    await setDoc(ref, { ...registration, status: 'accepted' });
    assert.equal(await discord(), null);
    for (const subset of [['play', 'raid'], ['member', 'play'], ['play']]) {
        assert.match(await eligibilityError(event, { ...user, roles: subset }), /Rolle/);
    }
    await setDoc(ref, { ...registration, status: 'accepted', userId: 'host', guests: ['m'], guestCheckins: { m: { checkedIn: true } } });
    assert.equal(await eligibilityError(event, user), null);
    assert.equal(await eligibilityError({ accessMode: 'role-required', requiredRoles: ['guest', 'play'] }, user), null);
});

test('missing references, duplicate selections, self references and cycles are invalid', () => {
    const all = new Map([['past', prior], ['future', event], ['third', { requirements: { attended: ['future'] } }]]);
    assert.equal(requirementsValid(requirements, all, ['future']), true);
    for (const spec of [{ attended: ['future'] }, { attended: ['third'] }, { attended: ['other'] },
        { attended: ['past', 'past'] }, { allRoles: 'member' }, { anyRoles: [true] }, { secret: true }]) {
        assert.equal(requirementsValid(spec, all, ['future']), false);
    }
    assert.equal(requirementsValid(requirements, all, ['future', 'past']), false);
});
