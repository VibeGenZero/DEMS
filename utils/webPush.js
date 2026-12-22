/** Recipient-scoped grants. Neither a session cookie nor a private server key is stored here. */
const { randomUUID } = require('node:crypto');
const { db, doc, getDoc, getDocs, setDoc, deleteDoc, collection, query, where, writeBatch } = require('../firebaseAdmin');
const { sharedSessionStore, sessionReference } = require('./sessionStore');
const { notificationTarget } = require('./inbox');
const { nextDelivery, memberDelivery, isDeliveryCurrent, withDeliveryLock } = require('./notificationDelivery');
const { configuration, activeConfiguration, normalizeSubscription, sendPush } = require('./pushTransport');

const deviceRef = id => doc(db, 'pushDevices', id);
const queueRef = id => doc(db, 'pushQueue', id);
const hasGrant = (row, userId) => row?.userId === userId && row?.publicKey === activeConfiguration()?.publicKey &&
    Date.parse(row.expiresAt) > Date.now() && Boolean(normalizeSubscription(row.subscription));

async function pushStatus(sid, userId) {
    const config = activeConfiguration();
    const row = (await getDoc(deviceRef(sessionReference(userId, sid)))).data();
    return { enabled: Boolean(config), active: Boolean(config && hasGrant(row, userId)), publicKey: config?.publicKey || null };
}

async function registerDevice(sid, userId, input) {
    const subscription = normalizeSubscription(input);
    const config = activeConfiguration();
    if (!subscription || !config) return false;
    return sharedSessionStore().withCurrent(sid, userId, (reference, expiresAt) => withDeliveryLock(userId, async () => {
        const ref = deviceRef(reference);
        const row = (await getDoc(ref)).data();
        if (hasGrant(row, userId) && JSON.stringify(subscription) === JSON.stringify(normalizeSubscription(row.subscription))) return true;
        await setDoc(ref, { userId, expiresAt, subscription, publicKey: config.publicKey, grant: randomUUID(),
            registeredAt: new Date().toISOString() });
        return true;
    }));
}

async function removeDevice(sid, userId) {
    return sharedSessionStore().withCurrent(sid, userId, reference => withDeliveryLock(userId, async () => {
        await deleteDoc(deviceRef(reference));
        return true;
    }));
}

// The grant in the encrypted push payload cannot authorize a request on its own.
// Recheck both the signed-in recipient and the underlying resource on every click.
async function resolvePush(sid, user, id, grant) {
    if (!activeConfiguration() || !/^[0-9a-f]{64}$/.test(id) || typeof grant !== 'string') return null;
    const row = (await getDoc(deviceRef(sessionReference(user.id, sid)))).data();
    if (!hasGrant(row, user.id) || row.grant !== grant) return null;
    const notice = (await getDoc(doc(db, 'notifications', id))).data();
    if (notice?.userId !== user.id || notice.deletedAt || notice.readAt) return null;
    if (!(await memberDelivery(user.id)).channels[notice.type]?.web) return null;
    const target = await notificationTarget(user, id);
    if (notice.target && !target) return null;
    return { target };
}

async function audience(userId) {
    const rows = await getDocs(query(collection(db, 'pushDevices'), where('userId', '==', userId)));
    const devices = new Map();
    for (const snap of rows.docs) {
        const row = snap.data();
        if (hasGrant(row, userId)) devices.set(row.grant, snap.ref);
        else await deleteDoc(snap.ref);
    }
    return devices;
}

// Only the first successful insertion into the inbox creates a job. New grants
// cannot inherit a digest queued before the operator opted in on this device.
async function queuePush(id, notice, now) {
    if (!activeConfiguration()) return;
    const { userId, type, expiresAt, pluginId, sourceId } = notice;
    await withDeliveryLock(userId, async () => {
        const grants = [...(await audience(userId)).keys()];
        if (!grants.length) return;
        const settings = await memberDelivery(userId);
        if (!settings.channels[type]?.web || !(await getDoc(doc(db, 'notifications', id))).exists()) return;
        const createdAt = now.toISOString();
        await setDoc(queueRef(id), { userId, type, sourceId, grants, createdAt, pluginId: pluginId || null,
            expiresAt: expiresAt || null, frequency: settings.frequency, deliverAt: nextDelivery(settings, now) || createdAt });
    });
}

async function deliverGroup(userId, ids, now, send) {
    const settings = await memberDelivery(userId);
    const pause = nextDelivery({ frequency: 'instant', quiet: settings.quiet }, now);
    const devices = await audience(userId);
    const groups = new Map();
    const batch = writeBatch(db);
    for (const id of ids) {
        const ref = queueRef(id);
        const job = (await getDoc(ref)).data();
        if (job?.userId !== userId || Date.parse(job.deliverAt) > now) continue;
        const entry = (await getDoc(doc(db, 'notifications', id))).data();
        if (!devices.size || !settings.channels[job.type]?.web || entry?.userId !== userId || entry.deletedAt || entry.readAt ||
            !await isDeliveryCurrent(job, now)) {
            batch.delete(ref);
            continue;
        }
        const rescheduled = settings.frequency === job.frequency ? null : nextDelivery(settings, new Date(job.createdAt));
        if (pause || Date.parse(rescheduled) > now) {
            batch.update(ref, { frequency: settings.frequency, deliverAt: [pause, rescheduled].filter(Boolean).sort().at(-1) });
            continue;
        }
        for (const grant of job.grants) {
            if (!devices.has(grant)) continue;
            if (!groups.has(grant)) groups.set(grant, []);
            groups.get(grant).push({ id, job });
        }
        // Claim before contacting a provider. Unknown outcomes are never retried.
        batch.delete(ref);
    }
    await batch.commit();
    let count = 0;
    for (const [grant, rows] of groups) {
        const ref = devices.get(grant);
        const row = (await getDoc(ref)).data();
        if (!hasGrant(row, userId) || row.grant !== grant) continue;
        try {
            await send(row.subscription, JSON.stringify({ id: rows[0].id, grant }));
            count++;
        } catch (error) {
            // Provider exceptions may contain credentials, request bodies and endpoint URLs.
            if ([404, 410].includes(error?.statusCode)) await deleteDoc(ref);
        }
    }
    return count;
}

async function flushPush({ now = new Date(), send = sendPush } = {}) {
    if (!activeConfiguration()) return 0;
    const byMember = new Map();
    for (const snap of (await getDocs(collection(db, 'pushQueue'))).docs) {
        const { userId, deliverAt } = snap.data();
        if (Date.parse(deliverAt) > now) continue;
        if (!byMember.has(userId)) byMember.set(userId, []);
        byMember.get(userId).push(snap.id);
    }
    let count = 0;
    for (const [userId, ids] of byMember) count += await withDeliveryLock(userId, () => deliverGroup(userId, ids, now, send));
    return count;
}

function startPushDelivery() {
    if (!activeConfiguration()) return;
    let busy = false;
    const run = async () => {
        if (busy) return;
        busy = true;
        try { await flushPush(); }
        catch { console.warn('Browser-Push konnte nicht verarbeitet werden.'); }
        finally { busy = false; }
    };
    run();
    setInterval(run, 30_000).unref();
}

module.exports = { configuration, normalizeSubscription, registerDevice, removeDevice, pushStatus, resolvePush,
    queuePush, flushPush, startPushDelivery };
