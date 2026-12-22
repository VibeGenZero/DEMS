const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');

process.env.SQLITE_PATH = path.join(createTempDir('inbox'), 'inbox.sqlite');
for (const key of Object.keys(process.env)) {
    if (key === 'DATABASE_URL' || key.startsWith('PG')) delete process.env[key];
}

const { db, doc, getDoc, setDoc } = require('../firebaseAdmin');
const { storeNotification, listNotifications, changeNotifications } = require('../utils/inbox');

const now = new Date('2026-12-20T14:00:00.000Z');
function notice(userId, key = 'accepted:1', type = 'registration') {
    return { userId, type, sourceId: 'reg-1', eventKey: key, message: 'Anmeldung bestätigt.',
        target: { type: 'event', id: 'raid-1' } };
}

test('retries preserve the first delivery and read timestamp for each recipient', async () => {
    const input = notice('u1');
    const ids = await Promise.all([storeNotification(input, now), storeNotification(input, now)]);
    assert.equal(ids[0], ids[1]);
    assert.notEqual(await storeNotification(notice('u2'), now), ids[0]);
    const id = ids[0];
    assert.equal((await listNotifications('u1')).unread, 1);
    const later = new Date(now.getTime() + 100);
    assert.equal(await changeNotifications('u1', [id], 'read', later), 1);
    await storeNotification({ ...input, message: 'Duplikat' });
    assert.equal(await changeNotifications('u1', [id], 'read'), 0);
    const { items, unread } = await listNotifications('u1');
    assert.equal(unread, 0);
    assert.deepEqual(items, [{ id, type: 'registration', message: input.message, target: input.target,
        createdAt: now.toISOString(), readAt: later.toISOString() }]);
    assert.equal((await listNotifications('u2')).unread, 1);
});

test('bulk deletion affects exactly the displayed set and a retry cannot resurrect removed messages', async () => {
    const a = notice('bulk', 'old');
    const first = await storeNotification(a, now);
    const next = await storeNotification(notice('bulk', 'same-ms'), now);
    assert.equal(await changeNotifications('bulk', [first, first], 'delete'), 1);
    await storeNotification(a);
    const { items } = await listNotifications('bulk');
    assert.deepEqual(items.map(item => item.id), [next]);
    const deleted = (await getDoc(doc(db, 'notifications', first))).data();
    assert.deepEqual(Object.keys(deleted).sort(), ['deletedAt', 'userId']);
});

test('category filtering precedes paging, ties sort by descending id, badge counts the entire inbox', async () => {
    const ids = await Promise.all(['a', 'b', 'c'].map(key => storeNotification(notice('pages', key), now)));
    await storeNotification(notice('pages', 'd', 'reminder'), new Date(now.getTime() + 1));
    const page = await listNotifications('pages', { category: 'registration', limit: 2 });
    assert.equal(page.unread, 4);
    assert.deepEqual(page.items.map(row => row.id), ids.sort().reverse().slice(0, 2));
    await changeNotifications('pages', [page.items[1].id], 'delete');
    const last = await listNotifications('pages', { category: 'registration', limit: 2, before: page.next });
    assert.deepEqual(last.items.map(row => row.id), [ids[2]]);
    assert.equal(last.next, null);
});

test('only whitelisted internal targets are accepted and returned', async () => {
    const input = notice('targets');
    for (const target of [{ type: 'url', id: 'example' }, { type: 'event', id: 'https://example.com' }]) {
        await assert.rejects(storeNotification({ ...input, target }), TypeError);
    }
    const id = await storeNotification({ ...input, target: { ...input.target, secret: 'private' } });
    assert.deepEqual((await listNotifications('targets')).items[0].target, input.target);
    await setDoc(doc(db, 'notifications', id), { ...input, createdAt: now.toISOString(),
        target: { type: 'url', id: 'private' }, checkinCode: 'private' });
    const output = await listNotifications('targets');
    assert.equal(output.items[0].target, null);
    assert.doesNotMatch(JSON.stringify(output), /private|checkinCode/);
});
