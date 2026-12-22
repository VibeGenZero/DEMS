/** Permission-filtered projection. No form answers or foreign event totals. */
const { db, doc, getDoc, collection, getDocs, query, where } = require('../firebaseAdmin');
const { getEffectivePermissions } = require('./permissions');
const { resolvedEventAccess, eventAccess } = require('./eventAccess');
const { changeRegistrationStatus } = require('./registrationStatus');
const { isEventOver } = require('./eventListing');
const { runBulkAction } = require('./bulkRegistrationService');
const { pluginHost } = require('../plugin-sdk');
const { createDataApi } = require('../plugin-sdk/data');

const DAY = 86400000;
const deadlines = row => Date.parse(row.deadline) || Infinity;

async function openSuggestions() {
    if (!pluginHost().isEnabled('event-submissions')) return [];
    return createDataApi('event-submissions', {}).where('submissions', 'status', '==', 'open');
}

function active(event, now) {
    return event?.status === 'active' && !isEventOver(event, now);
}

async function managementTasks(user, suggestions = openSuggestions, now = Date.now()) {
    const actor = { ...user, permissions: await getEffectivePermissions(user) };
    const events = await getDocs(collection(db, 'events'));
    const managed = new Map();
    const counts = { pending: 0, offered: 0, suggestions: 0, announcements: 0 };
    const drafts = [];
    const items = [];
    let authorized = actor.isAdmin || actor.permissions.some(p => ['events.manage', 'registrations.manage'].includes(p));
    for (const snapshot of events.docs) {
        const event = snapshot.data();
        const rights = resolvedEventAccess(actor, event);
        if (!rights.edit && !rights.registrations) continue;
        authorized = true;
        const id = snapshot.id;
        const title = event.title || 'Veranstaltung';
        if (event.status === 'draft' && rights.edit) drafts.push({ id, title });
        if (!active(event, new Date(now))) continue;
        const deadline = event.registrationDeadline || event.startDate || null;
        if (actor.isAdmin && event.announcementFailedAt) {
            items.push({ id, title, deadline: event.startDate || null, kind: 'announcements', failedAt: event.announcementFailedAt });
            counts.announcements++;
        }
        if (rights.registrations) managed.set(id, { id, title, deadline, pending: [], offered: [] });
    }
    if (!authorized) return null;
    if (managed.size) {
        const registrations = await getDocs(query(collection(db, 'registrations'),
            where('eventId', 'in', [...managed.keys()]), where('status', 'in', ['pending', 'offered'])));
        for (const snapshot of registrations.docs) {
            const row = snapshot.data();
            const event = managed.get(row.eventId);
            const entry = { id: snapshot.id, name: row.userName || 'Mitglied' };
            if (row.status === 'offered') {
                const remaining = Date.parse(row.offer?.expiresAt) - now;
                if (!(remaining > 0 && remaining <= DAY)) continue;
                entry.deadline = row.offer.expiresAt;
            }
            event[row.status].push(entry);
            counts[row.status]++;
        }
        for (const { id, title, deadline, pending, offered } of managed.values()) {
            if (pending.length) items.push({ id, title, deadline, kind: 'pending', entries: pending });
            if (offered.length) {
                offered.sort((a, b) => deadlines(a) - deadlines(b));
                items.push({ id, title, kind: 'offered', entries: offered, deadline: offered[0].deadline });
            }
        }
    }
    let suggestionsUnavailable = false;
    if (actor.isAdmin) {
        try {
            const rows = (await suggestions()).filter(row => row.status === 'open');
            if (rows.length) {
                items.push({ kind: 'suggestions', entries: rows.map(row => ({ name: row.title })) });
                counts.suggestions = rows.length;
            }
        } catch {
            suggestionsUnavailable = true;
        }
    }
    items.sort((a, b) => deadlines(a) - deadlines(b) || String(a.title).localeCompare(String(b.title), 'de'));
    return { counts, items, drafts, suggestionsUnavailable };
}

function decidePending(actor, eventId, registrationId, status) {
    return changeRegistrationStatus({
        registrationId, status, actor, expectStatus: 'pending', expectedEventId: eventId, requireActive: true
    });
}

async function decideApplications(actor, eventId, ids, action) {
    const event = (await getDoc(doc(db, 'events', eventId))).data();
    if (!event || !(await eventAccess(actor, event)).registrations) return { ok: false, code: 'forbidden' };
    if (!active(event)) return { ok: false, code: 'already_decided' };
    const status = { accept: 'accepted', reject: 'rejected', waitlist: 'waitlisted' }[action];
    if (ids.length === 1) return decidePending(actor, eventId, ids[0], status);
    return runBulkAction({ eventId, ids, action, actor, pendingOnly: true });
}

module.exports = { managementTasks, decidePending, decideApplications };
