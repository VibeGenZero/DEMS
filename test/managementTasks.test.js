const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');

process.chdir(createTempDir('management-tasks'));
delete process.env.NODE_ENV;
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(process.cwd(), 'tasks.sqlite');
const bot = require('../bot');
const { db, doc, getDoc, setDoc } = require('../firebaseAdmin');
const { withEventLock } = require('../utils/eventLock');
const { changeRegistrationStatus } = require('../utils/registrationStatus');
const { managementTasks, decidePending, decideApplications } = require('../utils/managementTasks');
after(() => bot.client.destroy());

const actor = { id: 'moderator', isAdmin: true };
const afterHours = n => new Date(Date.now() + n * 3600000).toISOString();
const event = { title: 'Runde', status: 'active', startDate: afterHours(12) };
const source = { eventId: 'own', userId: 'person', userName: 'Mitglied', formAnswers: { root: 'privat' }, status: 'pending' };

test('a concurrent Discord approval leaves neither a second decision nor a stale task count', async () => {
    await setDoc(doc(db, 'events', 'own'), event);
    await setDoc(doc(db, 'registrations', 'application'), source);
    const before = await managementTasks(actor);
    assert.equal(before.counts.pending, 1);
    assert.equal(before.items[0].entries[0].id, 'application');
    const discord = await changeRegistrationStatus({ registrationId: 'application', status: 'accepted', expectStatus: 'pending', actor });
    assert.equal(discord.ok, true);
    const web = await decidePending(actor, 'own', 'application', 'accepted');
    assert.equal(web.code, 'already_decided');
    const after = await managementTasks(actor);
    assert.equal(after.counts.pending, 0);
    assert.deepEqual(after.items, []);
});

test('tasks sort deadlines first, redact forms and survive an optional source outage', async () => {
    await setDoc(doc(db, 'registrations', 'second'), source);
    const offer = { expiresAt: afterHours(2) };
    await setDoc(doc(db, 'registrations', 'offer'), { ...source, status: 'offered', offer });
    await setDoc(doc(db, 'registrations', 'expired'), { ...source, status: 'offered', offer: { expiresAt: afterHours(-1) } });
    await setDoc(doc(db, 'events', 'draft'), { ...event, status: 'draft' });
    await setDoc(doc(db, 'events', 'failed'), { ...event, announcementFailedAt: afterHours(-1) });
    const data = await managementTasks(actor, async () => { throw new Error('plugin secret'); });
    assert.deepEqual(data.counts, { pending: 1, offered: 1, suggestions: 0, announcements: 1 });
    assert.equal(data.suggestionsUnavailable, true);
    assert.equal(data.items[0].kind, 'offered');
    assert.equal(data.drafts[0].id, 'draft');
    assert.doesNotMatch(JSON.stringify(data), /privat|plugin secret|expired/);
    const loaded = await managementTasks(actor, async () => [{ title: 'Neu', status: 'open' }, { title: 'Alt', status: 'rejected' }]);
    assert.equal(loaded.counts.suggestions, 1);
    assert.doesNotMatch(JSON.stringify(loaded), /Alt/);
});

test('a cancellation while decisions wait for the event lock blocks both single and bulk writes', async () => {
    for (const size of [1, 2]) {
        const eventId = 'cancel-' + size;
        const ref = doc(db, 'events', eventId);
        const ids = Array.from({ length: size }, (_, i) => eventId + '-' + i);
        await setDoc(ref, event);
        for (const id of ids) await setDoc(doc(db, 'registrations', id), { ...source, userId: id, eventId });
        let decision;
        await withEventLock(eventId, async () => {
            decision = decideApplications(actor, eventId, ids, 'accept');
            // Let the preflight read finish while the cancellation owns the write lock.
            await new Promise(resolve => setImmediate(resolve));
            await setDoc(ref, { ...event, status: 'cancelled' });
        });
        assert.equal((await decision).ok, false);
        for (const id of ids) assert.equal((await getDoc(doc(db, 'registrations', id))).data().status, 'pending');
    }
});

test('completed events disappear from pending decisions before automatic archival', async () => {
    const eventId = 'complete';
    await setDoc(doc(db, 'events', eventId), { ...event, startDate: afterHours(-5), endDate: afterHours(-2) });
    await setDoc(doc(db, 'registrations', 'old'), { ...source, eventId });
    const tasks = await managementTasks(actor);
    assert.ok(!tasks.items.some(row => row.id === eventId));
    assert.equal((await decideApplications(actor, eventId, ['old'], 'accept')).ok, false);
    assert.equal((await getDoc(doc(db, 'registrations', 'old'))).data().status, 'pending');
});
