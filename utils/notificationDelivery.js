/** Inbox entries are immediate. Discord and browser push observe the member's delivery window. */
const { db, doc, getDoc, setDoc, collection, query, where, getDocs, writeBatch } = require('../firebaseAdmin');
const { CATEGORIES, notificationId } = require('./inbox');
const { createKeyedLock } = require('./keyedLock');
const { getTimezone } = require('./timezone');
const { zonedParts, fromZonedParts } = require('./eventSeries');
const { buildEventUrl } = require('./eventUrl');
const { isHiddenEvent } = require('./eventListing');

const withDeliveryLock = createKeyedLock();
const LEGACY = { reminder: 'reminders', change: 'changes', waitlist: 'waitlist' };
const FREQUENCIES = ['instant', 'daily', 'weekly'];
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const fields = (obj, allowed) => obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).length > 0 && Object.keys(obj).every(key => allowed.includes(key));
const validQuiet = quiet => fields(quiet, ['start', 'end']) && ['start', 'end'].every(key =>
    typeof quiet[key] === 'string' && CLOCK.test(quiet[key])) && quiet.start !== quiet.end;

function effectiveDelivery(profile = {}) {
    const { frequency, quiet, channels: saved } = profile.delivery || {};
    const channels = {};
    for (const type of CATEGORIES) {
        const previous = profile.notifications?.[LEGACY[type]];
        const discord = typeof previous === 'boolean' ? previous : saved?.[type]?.discord;
        channels[type] = {
            web: saved?.[type]?.web !== false,
            discord: typeof discord === 'boolean' ? discord : !['comment', 'news', 'community', 'plugin'].includes(type)
        };
    }
    return { frequency: FREQUENCIES.includes(frequency) ? frequency : 'instant', quiet: validQuiet(quiet) ? quiet : null, channels };
}

function deliveryPatch(input, profile) {
    if (!fields(input, ['frequency', 'quiet', 'channels'])) return null;
    const delivery = effectiveDelivery(profile);
    if ('frequency' in input) {
        if (!FREQUENCIES.includes(input.frequency)) return null;
        delivery.frequency = input.frequency;
    }
    if ('quiet' in input) {
        if (input.quiet !== null && !validQuiet(input.quiet)) return null;
        delivery.quiet = input.quiet;
    }
    if ('channels' in input) {
        if (!fields(input.channels, CATEGORIES)) return null;
        for (const [type, values] of Object.entries(input.channels)) {
            if (!fields(values, ['web', 'discord']) || Object.values(values).some(value => typeof value !== 'boolean')) return null;
            Object.assign(delivery.channels[type], values);
        }
    }
    // Keep the original three switches working in older clients.
    const notifications = Object.fromEntries(Object.entries(LEGACY).map(([type, key]) => [key, delivery.channels[type].discord]));
    return { delivery, notifications };
}

function quietUntil(quiet, now, zone) {
    if (!quiet) return null;
    const parts = zonedParts(now, zone);
    const local = [parts.hour, parts.minute].map(n => String(n).padStart(2, '0')).join(':');
    const { start, end } = quiet;
    const overnight = start > end;
    const active = overnight ? local >= start || local < end : local >= start && local < end;
    if (!active) return null;
    const [hour, minute] = end.split(':').map(Number);
    const day = parts.day + (overnight && local >= start ? 1 : 0);
    return fromZonedParts({ ...parts, day, hour, minute, second: 0 }, zone);
}

/** Resolve local calendar dates independently, including 23/25-hour days. */
function nextDelivery({ frequency, quiet }, now = new Date(), zone = getTimezone()) {
    if (frequency === 'instant') return quietUntil(quiet, now, zone)?.toISOString() || null;
    const parts = zonedParts(now, zone);
    const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
    const weekly = frequency === 'weekly';
    // Yesterday's (or last Monday's) 09:00 may still be waiting for quiet hours to end.
    let day = parts.day + (weekly ? (8 - weekday) % 7 - 7 : -1);
    for (;;) {
        const morning = fromZonedParts({ ...parts, day, hour: 9, minute: 0, second: 0 }, zone);
        const delivery = quietUntil(quiet, morning, zone) || morning;
        if (delivery > now) return delivery.toISOString();
        day += weekly ? 7 : 1;
    }
}

function describeDelivery(profile) {
    const settings = effectiveDelivery(profile);
    return { ...settings, timeZone: getTimezone(), nextDeliveryAt: nextDelivery(settings) };
}

async function memberDelivery(userId) {
    const profile = await getDoc(doc(db, 'users', userId));
    return effectiveDelivery(profile.data() || {});
}

/** Persist each transition once. The existing DM senders keep their buttons and templates. */
async function prepareDelivery(notice, now) {
    const { userId, type, message, sourceId, expiresAt, target } = notice;
    const settings = await memberDelivery(userId);
    const { web, discord } = settings.channels[type];
    const plan = { web, immediate: false };
    if (!discord || notice.discord === false) return plan;
    return withDeliveryLock(userId, async () => {
        const ref = doc(db, 'notificationOutbox', notificationId(notice));
        if ((await getDoc(ref)).exists()) return plan;
        const deliverAt = nextDelivery(settings, now);
        if (!deliverAt) {
            // Reserve before the external call. This is not a delivery receipt.
            await setDoc(ref, { userId, status: 'claimed', claimedAt: now.toISOString() });
            return { web, immediate: true };
        }
        const eventId = target?.type === 'event' ? target.id : null;
        await setDoc(ref, { userId, type, sourceId, message, eventId, expiresAt: expiresAt || null,
            pluginId: notice.pluginId || null, status: 'pending', deliverAt });
        return plan;
    });
}

async function current(row, now) {
    if (row.pluginId) {
        try {
            const host = require('../plugin-sdk').pluginHost();
            if (!host.isEnabled(row.pluginId) || !host.entryOf(row.pluginId)?.manifest?.permissions.includes('notifications:send')) return false;
        } catch { return false; }
    }
    if (row.eventId) {
        const event = (await getDoc(doc(db, 'events', row.eventId))).data();
        if (!event || event.status === 'draft' || isHiddenEvent(event)) return false;
        if (row.expiresAt && event.status !== 'active') return false;
    }
    if (!row.expiresAt) return true;
    if (!(Date.parse(row.expiresAt) > now.getTime())) return false;
    if (row.type !== 'waitlist') return true;
    const reg = (await getDoc(doc(db, 'registrations', row.sourceId))).data();
    return reg?.userId === row.userId && reg.status === 'offered' && reg.offer?.expiresAt === row.expiresAt;
}

function digest(entries) {
    const lines = ['Deine Zusammenfassung'];
    for (const { message, eventId } of entries) {
        const line = '• ' + message.replace(/\s+/g, ' ').slice(0, 360) + (eventId ? ' ' + buildEventUrl(eventId) : '');
        if (lines.join('\n').length + line.length > 1900) {
            lines.push('Weitere Hinweise findest du auf der Website.');
            break;
        }
        lines.push(line);
    }
    return lines.join('\n').replaceAll('@', '@\u200b');
}

async function deliverDue(userId, refs, now, send) {
    const settings = await memberDelivery(userId);
    const pause = quietUntil(settings.quiet, now, getTimezone());
    const claimed = new Map();
    const batch = writeBatch(db);
    for (const ref of refs) {
        // A concurrent pass may already have processed this entry.
        const row = (await getDoc(ref)).data();
        if (row?.status !== 'pending' || Date.parse(row.deliverAt) > now) continue;
        if (!settings.channels[row.type]?.discord || !await current(row, now)) {
            batch.set(ref, { userId, status: 'dropped' });
        } else if (pause) {
            batch.update(ref, { deliverAt: pause.toISOString() });
        } else {
            claimed.set(ref, row);
            batch.set(ref, { userId, status: 'claimed', claimedAt: now.toISOString() });
        }
    }
    await batch.commit();
    if (!claimed.size) return 0;
    let sent = false;
    try {
        sent = await send(userId, digest(claimed.values())) === true;
    } catch (error) {
        console.error('Notification digest failed:', error.message);
    }
    const result = writeBatch(db);
    for (const [ref, row] of claimed) result.set(ref, sent ? { userId, status: 'sent', sentAt: now.toISOString() } : row);
    await result.commit();
    return sent ? 1 : 0;
}

/** One summary per member, including missed windows after downtime. */
async function flushDeliveries({ now = new Date(), send = require('./botSettings').sendAutomaticDM } = {}) {
    const pending = await getDocs(query(collection(db, 'notificationOutbox'), where('status', '==', 'pending')));
    const due = new Map();
    for (const snap of pending.docs) {
        const { userId, deliverAt } = snap.data();
        if (Date.parse(deliverAt) > now) continue;
        if (!due.has(userId)) due.set(userId, []);
        due.get(userId).push(snap.ref);
    }
    let count = 0;
    for (const [userId, refs] of due) {
        count += await withDeliveryLock(userId, () => deliverDue(userId, refs, now, send));
    }
    return count;
}

module.exports = { effectiveDelivery, deliveryPatch, describeDelivery, nextDelivery, prepareDelivery, flushDeliveries, withDeliveryLock,
    isDeliveryCurrent: current, memberDelivery };
