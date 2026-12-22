/** Shared bulk decisions. The queue checks all application states in the same lock as the write. */
const { db, doc, getDoc, writeBatch } = require('../firebaseAdmin');
const { withEventLock } = require('./eventLock');
const { planBulkAction } = require('./bulkRegistrations');
const { eventAccess } = require('./eventAccess');
const { isEventOver } = require('./eventListing');
const { clearedCheckins } = require('./participations');
const { notifyRegistrationsChanged } = require('./announcementRefresh');
const { closePendingRequests, actorName } = require('./approvalRequests');
const { emitRegistrationCorrected } = require('../plugin-sdk/coreHooks');

async function runBulkAction({ eventId, action, ids, actor, pendingOnly = false }) {
    const { notifyStatusChange } = require('./registrationService');
    const { promoteFromWaitlist, addAuditLog, loadEventRegistrations } = require('./eventUtils');
    if (!pendingOnly && !actor?.isAdmin) return { ok: false, code: 'forbidden' };
    // Plan on the fresh state and write everything under the event lock
    const locked = await withEventLock(eventId, async () => {
        const lockedEvent = (await getDoc(doc(db, 'events', eventId))).data();

        if (!lockedEvent) return { code: 'not_found' };
        if (pendingOnly && !(await eventAccess(actor, lockedEvent)).registrations) return { code: 'forbidden' };
        if (pendingOnly && (lockedEvent.status !== 'active' || isEventOver(lockedEvent))) return { code: 'already_decided' };
        const registrations = await loadEventRegistrations(eventId);
        const registrationsById = new Map(registrations.map(reg => [reg.id, reg]));
        if (pendingOnly && ids.some(id => registrationsById.get(id)?.status !== 'pending')) {
            return { code: 'already_decided' };
        }
        const { hasRequirements, eligibilityError } = require('./eventRequirements');
        const excluded = new Set();
        if (action === 'accept' && hasRequirements(lockedEvent)) {
            for (const id of ids) {
                const row = registrationsById.get(id);
                if (row && await eligibilityError(lockedEvent, { id: row.userId })) excluded.add(id);
            }
        }
        const result = planBulkAction({ action, ids: ids.filter(id => !excluded.has(id)), registrations, event: lockedEvent });
        result.skipped.push(...excluded);
        if (result.changes.length > 0) {
            const batch = writeBatch(db);
            const corrections = [];
            for (const change of result.changes) {
                const previous = registrationsById.get(change.id);
                const update = { status: change.to, statusRevision: (previous.statusRevision || 0) + 1 };
                if (change.slotId !== undefined) update.slotId = change.slotId;
                // A decision ends a waitlist offer (B-15)
                if (change.from === 'offered') update.offer = null;
                // Leaving the bench counts as registered now, for the waitlist order (B-17)
                if (change.from === 'tentative') update.createdAt = new Date().toISOString();
                if (change.clearCheckin) Object.assign(update, clearedCheckins(registrationsById.get(change.id)));
                batch.update(doc(db, 'registrations', change.id), update);
                corrections.push({ ...previous, ...update, id: change.id });
            }
            await batch.commit();
            for (const row of corrections) emitRegistrationCorrected(row.id, row);
        }
        return { plan: result, event: lockedEvent, registrationsById };
    });

    if (locked.code) return { ok: false, code: locked.code };
    const { plan, event, registrationsById } = locked;

    // Tell every member whose status changed, one after another (never throws)
    for (const change of plan.changes) {
        await notifyStatusChange({
            registration: registrationsById.get(change.id), eventId, event, status: change.to,
            slotId: change.slotId === undefined ? registrationsById.get(change.id).slotId : change.slotId
        });
    }
    // Requests in the approval channel show the decision (B-06)
    for (const change of plan.changes) {
        await closePendingRequests([registrationsById.get(change.id)], { status: change.to, actorName: actorName(actor) }, event);
    }
    const counts = { accepted: 0, waitlisted: 0, rejected: 0 };
    plan.changes.forEach(change => { counts[change.to] += 1; });
    if (counts.rejected > 0) await promoteFromWaitlist(eventId, event);
    if (plan.changes.length > 0) notifyRegistrationsChanged(eventId);

    const summary = [
        `${counts.accepted} angenommen`, `${counts.waitlisted} Warteliste`, `${counts.rejected} abgelehnt`,
        `${plan.full.length} ohne freien Platz`, `${plan.skipped.length} übersprungen`
    ].join(', ');
    await addAuditLog('BULK_UPDATE_REGISTRATIONS', actor.id, `${action}: ${summary}`, eventId);

    return { ok: true,
        ...counts,
        full: plan.full.length,
        skipped: plan.skipped.length,
        results: plan.changes.map(change => ({
            id: change.id, status: change.to,
            slotId: change.slotId === undefined ? (registrationsById.get(change.id).slotId || null) : change.slotId
        }))
    };
}

module.exports = { runBulkAction };
