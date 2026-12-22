/** Recipient-owned in-app notifications. This module never sends Discord messages. */
const { createHash } = require('node:crypto');
const { db, doc, getDoc, setDoc, collection, query, where, getDocs, writeBatch } = require('../firebaseAdmin');
const { createKeyedLock } = require('./keyedLock');

const withInboxLock = createKeyedLock();
const CATEGORIES = ['registration', 'waitlist', 'change', 'reminder', 'comment', 'game', 'badge', 'news', 'community', 'plugin'];
const PAGE_SIZE = 50;
const ID = /^[0-9a-f]{64}$/;
const CURSOR = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\.[0-9a-f]{64}$/;

function isValidCursor(value) {
    if (typeof value !== 'string' || !CURSOR.test(value)) return false;
    const iso = value.slice(0, 24);
    return new Date(iso).toJSON() === iso;
}

function internalTarget(target) {
    if (!target || !['event', 'poll', 'profile', 'game', 'news', 'comment', 'plugin'].includes(target.type)) return null;
    if (typeof target.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(target.id)) return null;
    return { type: target.type, id: target.id };
}

function notificationId({ userId, type, sourceId, eventKey }) {
    return createHash('sha256').update(JSON.stringify([userId, type, sourceId, eventKey])).digest('hex');
}

/** Internal producers supply the same eventKey on retries of a single transition. */
async function recordNotification({ userId, type, sourceId, eventKey, message, target }, now = new Date()) {
    if (!CATEGORIES.includes(type) || ![userId, sourceId, eventKey, message].every(s => typeof s === 'string' && s.trim())
        || (target != null && !internalTarget(target))) {
        throw new TypeError('Invalid notification');
    }
    const id = notificationId({ userId, type, sourceId, eventKey });
    return withInboxLock(userId, async () => {
        const ref = doc(db, 'notifications', id);
        const created = !(await getDoc(ref)).exists();
        if (created) {
            await setDoc(ref, { userId, type, sourceId, eventKey, message, target: internalTarget(target),
                createdAt: now.toISOString(), readAt: null });
        }
        return { id, created };
    });
}

async function storeNotification(notice, now) {
    const { id, created } = await recordNotification(notice, now);
    if (created) {
        try { await require('./webPush').queuePush(id, notice, now || new Date()); }
        catch { console.warn('Browser-Push konnte nicht vorgemerkt werden.'); }
    }
    return id;
}

/** The stored reference is not an access grant. Resolve it for the current member. */
async function notificationTarget(user, id) {
    if (!ID.test(id)) return null;
    const snapshot = await getDoc(doc(db, 'notifications', id));
    const notice = snapshot.exists() && snapshot.data();
    if (!notice || notice.userId !== user.id || notice.deletedAt) return null;
    let target = internalTarget(notice.target);
    if (!target) return null;
    if (target.type === 'comment') {
        const reply = await getDoc(doc(db, 'comments', target.id));
        if (!reply.exists() || !reply.data().replyTo) return null;
        const parent = await getDoc(doc(db, 'comments', reply.data().replyTo));
        if (!parent.exists() || parent.data().userId !== user.id || parent.data().eventId !== reply.data().eventId) return null;
        target = internalTarget({ type: 'event', id: reply.data().eventId });
        if (!target) return null;
    }
    if (target.type === 'event') {
        const event = await getDoc(doc(db, 'events', target.id));
        if (!event.exists() || !require('./eventUtils').isEventVisibleTo(user, event.data())) return null;
    }
    if (target.type === 'poll' && !(await getDoc(doc(db, 'polls', target.id))).exists()) return null;
    if (target.type === 'news' && !await require('./communityPosts').readablePost(target.id, user)) return null;
    if (target.type === 'plugin') {
        const host = require('../plugin-sdk').pluginHost();
        if (target.id === 'event-feedback' && host.isEnabled(target.id)) return target;
        const active = host.surfaces('navigation', user);
        if (!active.some(row => row.pluginId === target.id)) return null;
    }
    if (target.type === 'game') {
        if (!require('../plugin-sdk').pluginHost().isEnabled('spielesuche')) return null;
        const data = require('../plugin-sdk/data').createDataApi('spielesuche', {});
        const game = await data.get('games', target.id);
        if (!game || Date.parse(game.end) <= Date.now() || await data.get('bans', user.id)) return null;
        if (!await data.get('seats', target.id + '_' + game.host)) return null;
    }
    return target;
}

const documentsOf = userId => getDocs(query(collection(db, 'notifications'), where('userId', '==', userId)));
const cursor = row => row.createdAt + '.' + row.id;

/** Cursor order includes the id for ties and survives deletion of a page's last item. */
async function listNotifications(userId, { category, limit = PAGE_SIZE, before } = {}) {
    const rows = [];
    let unread = 0;
    for (const snap of (await documentsOf(userId)).docs) {
        const { type, message, target, createdAt, readAt, deletedAt } = snap.data();
        if (deletedAt) continue;
        if (!readAt) unread++;
        if (category && category !== type) continue;
        const row = { id: snap.id, type, message, target: internalTarget(target), createdAt, readAt };
        if (!before || cursor(row) < before) rows.push(row);
    }
    rows.sort((a, b) => {
        const left = cursor(a);
        const right = cursor(b);
        return left === right ? 0 : left < right ? 1 : -1;
    });
    const items = rows.slice(0, limit);
    return { items, unread, next: rows.length > limit ? cursor(items.at(-1)) : null };
}

/**
 * Bulk operations use the exact ids displayed, never a fresh selection of the inbox.
 * Validate the entire selection before committing. Return null for missing or foreign ids.
 */
async function changeNotifications(userId, ids, action, now = new Date()) {
    if (!['read', 'delete'].includes(action)) throw new TypeError('Invalid notification action');
    return withInboxLock(userId, async () => {
        const batch = writeBatch(db);
        let changed = 0;
        for (const id of new Set(ids)) {
            if (typeof id !== 'string' || !ID.test(id)) return null;
            const ref = doc(db, 'notifications', id);
            const snap = await getDoc(ref);
            const data = snap.exists() && snap.data();
            if (!data || data.userId !== userId || data.deletedAt) return null;
            if (action === 'delete') {
                // Forget content but retain the delivery id so a retry stays invisible.
                batch.set(ref, { userId, deletedAt: now.toISOString() });
            } else {
                if (data.readAt) continue;
                batch.update(ref, { readAt: now.toISOString() });
            }
            changed++;
        }
        if (changed) await batch.commit();
        return changed;
    });
}

/** Include delivery markers when erasing an account. */
async function commitAccountDeletion(userId, batch) {
    return require('./notificationDelivery').withDeliveryLock(userId, () => withInboxLock(userId, async () => {
        for (const snap of (await documentsOf(userId)).docs) batch.delete(snap.ref);
        for (const name of ['notificationOutbox', 'pushQueue', 'pushDevices']) {
            const outbox = await getDocs(query(collection(db, name), where('userId', '==', userId)));
            for (const snap of outbox.docs) batch.delete(snap.ref);
        }
        await batch.commit();
    }));
}

module.exports = { CATEGORIES, PAGE_SIZE, isValidCursor, notificationId, storeNotification, listNotifications, notificationTarget, changeNotifications, commitAccountDeletion };
