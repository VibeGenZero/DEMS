const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { promisify } = require('node:util');
const webpush = require('web-push');
const { createTempDir } = require('./helpers');
const directory = createTempDir('browser-push');
process.chdir(directory);
delete process.env.NODE_ENV;
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(directory, 'push.sqlite');
process.env.TIMEZONE = 'Europe/Berlin';
const { db, doc, setDoc, getDoc, writeBatch, getDocs, collection } = require('../firebaseAdmin');
const { sharedSessionStore, sessionReference } = require('../utils/sessionStore');
const { notifyMember } = require('../utils/memberNotices');
const { changeNotifications, commitAccountDeletion } = require('../utils/inbox');
const { normalizeSubscription, configuration, registerDevice, removeDevice, pushStatus, flushPush, resolvePush } = require('../utils/webPush');
const store = sharedSessionStore();
const set = promisify(store.set.bind(store));
const destroy = promisify(store.destroy.bind(store));
const night = new Date('2026-10-24T21:00:00Z');
const morning = new Date('2026-10-25T06:00:00Z');
const settings = { frequency: 'instant', quiet: { start: '22:00', end: '07:00' } };
const sample = userId => ({ userId, type: 'news', sourceId: 'secret', eventKey: 'accepted', message: 'Nicht auf dem Sperrbildschirm' });
const subscription = key => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/long-device-token-example-' + key,
    expirationTime: null,
    keys: { auth: Buffer.alloc(16, 5).toString('base64url'), p256dh: webpush.generateVAPIDKeys().publicKey }
});
const device = (uid, sid) => doc(db, 'pushDevices', sessionReference(uid, sid));
const subscribe = async (userId, sid, delivery = {}) => {
    await setDoc(doc(db, 'users', userId), { delivery });
    await set(sid, { user: { id: userId }, cookie: { expires: new Date(Date.now() + 600000).toISOString() } });
    const data = subscription(sid);
    assert.ok(await registerDevice(sid, userId, data));
    return data;
};

test('only strict Push API subscriptions from known providers and well-formed server keys are accepted', () => {
    const input = subscription('test');
    for (const prefix of ['fcm.googleapis.com/fcm/send/', 'updates.push.services.mozilla.com/wpush/v2/', 'web.push.apple.com/']) {
        const value = { ...input, endpoint: 'https://' + prefix + 'long-token-example-1234' };
        assert.deepEqual(normalizeSubscription(value), value);
    }
    for (const endpoint of [
        'http://fcm.googleapis.com/fcm/send/long-token-example-1234', 'https://127.0.0.1/x', 'https://web.push.apple.com.evil.test/long-token-example-1234',
        'https://x@web.push.apple.com/long-token-example-1234', input.endpoint + '?next=https://example.com', input.endpoint + '#more',
        'https://fcm.googleapis.com:444/fcm/send/long-token-example-1234', 'https://fcm.googleapis.com/other/long-token-example-1234',
        input.endpoint + '/../next', input.endpoint + '%0A', input.endpoint + 'a'.repeat(2048), null
    ]) assert.equal(normalizeSubscription({ ...input, endpoint }), null, String(endpoint).slice(0, 100));
    for (const patch of [
        { keys: { ...input.keys, auth: 'wrong' } }, { keys: { ...input.keys, p256dh: Buffer.alloc(65).toString('base64url') } },
        { userId: 'foreign' }, { expirationTime: Date.now() - 1 }, { expirationTime: 'tomorrow' }, { expirationTime: 9e15 }
    ]) assert.equal(normalizeSubscription({ ...input, ...patch }), null);
    const keys = webpush.generateVAPIDKeys();
    const env = { WEB_PUSH_PRIVATE_KEY: keys.privateKey, WEB_PUSH_PUBLIC_KEY: keys.publicKey, WEB_PUSH_SUBJECT: 'mailto:push@example.org' };
    assert.equal(configuration({}), null);
    assert.equal(configuration({ ...env, WEB_PUSH_PRIVATE_KEY: 'invalid' }), null);
    assert.equal(configuration({ ...env, WEB_PUSH_PRIVATE_KEY: webpush.generateVAPIDKeys().privateKey }), null);
    assert.equal(configuration({ ...env, WEB_PUSH_SUBJECT: 'http://insecure.example' }), null);
    assert.equal(configuration(env).publicKey, keys.publicKey);
});

test('registration is session-bound and idempotent while logout and remote revocation leave other devices intact', async () => {
    const user = 'device-owner';
    const a = await subscribe(user, 'A');
    const before = (await getDoc(device(user, 'A'))).data();
    assert.equal(await registerDevice('A', 'someone-else', a), false);
    assert.ok(await registerDevice('A', user, a));
    assert.deepEqual((await getDoc(device(user, 'A'))).data(), before);
    await subscribe(user, 'B');
    await subscribe(user, 'C');
    await notifyMember(sample(user));
    await store.revokeFor(user, 'B', sessionReference(user, 'A'));
    await destroy('C');
    assert.equal((await getDoc(device(user, 'A'))).exists(), false);
    assert.equal((await getDoc(device(user, 'C'))).exists(), false);
    assert.equal(await registerDevice('C', user, a), false);
    const sent = [];
    await flushPush({ send: async (target, payload) => sent.push([target.endpoint, payload]) });
    assert.equal(sent.length, 1);
    assert.match(sent[0][0], /-B$/);
    const payload = JSON.parse(sent[0][1]);
    assert.deepEqual(Object.keys(payload).sort(), ['grant', 'id']);
    const lookup = () => resolvePush('B', { id: user }, payload.id, payload.grant);
    assert.deepEqual(await lookup(), { target: null });
    assert.equal(await resolvePush('B', { id: user }, payload.id, 'foreign'), null);
    await removeDevice('B', user);
    assert.equal(await lookup(), null);
    assert.equal((await pushStatus('B', user)).active, false);
});

test('quiet hours survive the clock change, concurrent producers and retries yield a single neutral push', async () => {
    const user = 'quiet';
    await subscribe(user, 'quiet-sid', settings);
    const notice = sample(user);
    const queue = () => notifyMember(notice, night);
    await Promise.all([queue(), queue()]);
    const sent = [];
    const send = async (target, payload) => sent.push(payload);
    await flushPush({ send, now: night });
    assert.equal(sent.length, 0);
    await Promise.all([flushPush({ send, now: morning }), flushPush({ send, now: morning })]);
    await queue();
    await flushPush({ send, now: morning });
    assert.equal(sent.length, 1);
    assert.doesNotMatch(sent[0], /Nicht|secret|quiet|http/);
});

test('one daily push per device, no delivery for read, deleted, disabled or newly opted-in subscriptions', async () => {
    const user = 'daily';
    const delivery = { frequency: 'daily' };
    await subscribe(user, 'daily-A', delivery);
    const { id } = await notifyMember(sample(user), night);
    const add = eventKey => notifyMember({ ...sample(user), eventKey }, night);
    const second = await add('later');
    const third = await add('more');
    await changeNotifications(user, [id], 'read');
    await changeNotifications(user, [third.id], 'delete');
    await add('more-still');
    await subscribe(user, 'daily-B', delivery);
    const sent = [];
    const send = async (target, payload) => sent.push([target.endpoint, JSON.parse(payload).id]);
    await flushPush({ now: morning, send });
    assert.equal(sent.length, 0);
    const due = new Date('2026-10-25T08:00:00Z');
    await flushPush({ now: due, send });
    assert.equal(sent.length, 1);
    assert.match(sent[0][0], /daily-A$/);
    assert.ok(![id, third.id].includes(sent[0][1]));
    assert.ok(second.id);
    await add('disabled');
    await setDoc(doc(db, 'users', user), { delivery: { channels: { news: { web: false } } } });
    await flushPush({ now: due, send });
    assert.equal((await add('off')).id, null);
    assert.equal(sent.length, 1);
});

test('a permanently rejected grant is forgotten; transient failures cannot leak an endpoint', async () => {
    const user = 'expired';
    await subscribe(user, 'gone');
    await subscribe(user, 'transient');
    await notifyMember(sample(user));
    const send = async sub => { throw Object.assign(new Error(sub.endpoint), { statusCode: sub.endpoint.endsWith('gone') ? 410 : 503 }); };
    await flushPush({ send });
    assert.equal((await pushStatus('gone', user)).active, false);
    assert.equal((await pushStatus('transient', user)).active, true);
    await commitAccountDeletion(user, writeBatch(db));
    for (const name of ['pushQueue', 'pushDevices']) {
        assert.ok(!(await getDocs(collection(db, name))).docs.some(row => row.data().userId === user));
    }
});

test('session pruning also erases push grants and mock delivery never contacts a provider', async t => {
    const user = 'expired-login';
    const sid = 'prune';
    await subscribe(user, sid);
    const spy = t.mock.method(webpush, 'sendNotification', () => { throw new Error('Forbidden network call'); });
    await notifyMember(sample(user));
    await flushPush();
    assert.equal(spy.mock.callCount(), 0);
    await set(sid, { user: { id: user }, cookie: { expires: new Date(Date.now() - 1000).toISOString() } });
    await store.pruneExpired();
    assert.equal((await getDoc(device(user, sid))).exists(), false);
});
