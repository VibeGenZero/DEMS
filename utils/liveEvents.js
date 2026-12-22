/** Request-local projections. All counters derive from the same registration snapshot. */
const { guestCheckinOf } = require('./participations');
const { waitlistPositions, describePlaces } = require('./capacity');
const { buildSlotSummary, getSlots } = require('./slotService');
const { myRegistrationStatus, isEventOver, isRegistrationClosed, isUnregisterClosed } = require('./eventListing');

/**
 * Resolve the signed-in member's registration. A guest never gets their host's fields.
 * @param {object[]} registrations -> Registrations of one event, with document IDs.
 * @param {string} userId -> Current user.
 * @returns {object} -> Private /my-registration response.
 */
function memberRegistration(registrations, userId) {
    const own = registrations.find(row => row.userId === userId);
    if (own) {
        const result = { ...own, registered: true };
        if (own.status === 'waitlisted') result.waitlistPosition = waitlistPositions(registrations).get(own.id) || null;
        return result;
    }
    const hosts = registrations.filter(row => Array.isArray(row.guests) && row.guests.includes(userId));
    const host = hosts.find(row => row.status === 'accepted') || hosts[0];
    if (!host) return { registered: false };
    const { checkedIn, checkedInAt } = guestCheckinOf(host, userId);
    return { registered: true, asGuest: true, id: host.id, status: host.status, checkedIn, checkedInAt };
}

function ownState(registrations, userId) {
    const row = memberRegistration(registrations, userId);
    if (!row.registered) return { registered: false };
    return {
        registered: true, asGuest: !!row.asGuest, status: row.status,
        slotId: row.slotId, preferredSlotId: row.preferredSlotId, waitlistPosition: row.waitlistPosition,
        checkedIn: !!row.checkedIn, checkedInAt: row.checkedInAt,
        offer: row.offer?.expiresAt ? { expiresAt: row.offer.expiresAt } : undefined
    };
}

/**
 * Project only count, deadline and participation changes. No event or registration spreads.
 * @param {string} id -> Event ID.
 * @param {object} event -> Visible event.
 * @param {object[]} registrations -> Registrations of this event.
 * @param {string} userId -> Current user.
 * @param {boolean} detail -> Include the viewer's detailed state.
 * @returns {object} -> Safe data for a live update.
 */
function liveEvent(id, event, registrations, userId, detail = false) {
    const places = describePlaces(registrations, event.maxParticipants);
    return {
        id, places, maxParticipants: event.maxParticipants || 0, currentParticipants: places.taken,
        slotSummary: buildSlotSummary(getSlots(event), registrations),
        waitlistCount: places.waitlist, myStatus: myRegistrationStatus(registrations, userId),
        registrationDeadline: event.registrationDeadline || null,
        registrationClosed: isRegistrationClosed(event) || isEventOver(event) || (!!event.status && event.status !== 'active'),
        ...(detail ? { registration: ownState(registrations, userId), unregisterClosed: isUnregisterClosed(event) } : {})
    };
}
module.exports = { liveEvent, memberRegistration };
