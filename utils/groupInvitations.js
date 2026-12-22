/** A group can invite members to the individual event flow. It never writes a registration. */
const { db, doc, getDoc, getDocs, setDoc, collection, query, where } = require('../firebaseAdmin');
const { isRegistrationClosed, isHiddenEvent } = require('./eventListing');
const { eligibilityError } = require('./eventRequirements');
const { isEventVisibleTo, loadEventRegistrations } = require('./eventUtils');
const { getSlots, countSlotOccupancy, hasFreePlace } = require('./slotService');
const { countOccupiedPlaces } = require('./capacity');
const { ProfileError } = require('./communityProfile');
const { notifyMember } = require('./memberNotices');

function available(event, user, now) {
    if (event?.status !== 'active' || isHiddenEvent(event)
        || !isEventVisibleTo(user, event) || isRegistrationClosed(event, now)) return false;
    return event.accessMode !== 'role-required' || !event.requiredRoles?.length || event.requiredRoles.some(id => user.roles?.includes(id));
}

async function mayInvite(event, user) {
    return available(event, user) && !await eligibilityError(event, user);
}

function invitationStatus(event, registrations, user, now = new Date()) {
    if (!available(event, user, now)) return null;
    if (registrations.some(row => row.userId === user.id || row.guests?.includes(user.id) ||
        row.pendingGuests?.some(item => item.userId === user.id && item.status === 'pending'))) return null;
    const slots = getSlots(event);
    if (slots.length) {
        const occupancy = countSlotOccupancy(slots, registrations);
        return slots.some(slot => hasFreePlace(slot, occupancy)) ? 'open' : 'waitlist';
    }
    return event.maxParticipants > 0 && countOccupiedPlaces(registrations) >= event.maxParticipants ? 'waitlist' : 'open';
}

const eventRows = groupId => getDocs(query(collection(db, 'communityGroupEvents'), where('groupId', '==', groupId)));

async function eventOptions(user, groupId) {
    const invited = new Set((await eventRows(groupId)).docs.map(ref => ref.data().eventId));
    const events = await getDocs(query(collection(db, 'events'), where('status', '==', 'active')));
    const options = [];
    for (const item of events.docs) {
        const event = item.data();
        if (!invited.has(item.id) && await mayInvite(event, user))
            options.push({ id: item.id, title: event.title, startDate: event.startDate });
    }
    return options.sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
}

async function visibleInvites(groupId, membershipId, viewer) {
    const invitations = [];
    for (const item of (await eventRows(groupId)).docs) {
        const { eventId, recipients } = item.data();
        if (!recipients.includes(membershipId)) continue;
        const event = (await getDoc(doc(db, 'events', eventId))).data();
        if (!await mayInvite(event, viewer)) continue;
        const status = invitationStatus(event, await loadEventRegistrations(eventId), viewer);
        if (status) invitations.push({ id: eventId, title: event.title, startDate: event.startDate, status });
    }
    return invitations;
}

async function sendEventInvites(group, eventId, actor) {
    if (typeof eventId !== 'string' || !eventId || eventId.includes('/')) throw new ProfileError(400, 'Ungültiges Event.');
    const ref = doc(db, 'communityGroupEvents', group.id + '_' + eventId);
    if ((await getDoc(ref)).exists()) throw new ProfileError(409, 'Die Gruppe wurde bereits eingeladen.');
    const event = (await getDoc(doc(db, 'events', eventId))).data();
    if (!await mayInvite(event, actor)) throw new ProfileError(400, 'Dieses Event ist nicht verfügbar.');
    const registrations = await loadEventRegistrations(eventId);
    const recipients = [];
    for (const member of group.members) {
        if (member.userId === actor.id) continue;
        const profile = (await getDoc(doc(db, 'users', member.userId))).data();
        if (!profile || profile.acceptInvitations === false) continue;
        const info = await require('../bot').fetchMemberRoleIds(member.userId);
        if (!info?.isMember) continue;
        const recipient = { id: member.userId, roles: info.roleIds };
        if (await eligibilityError(event, recipient)) continue;
        const status = invitationStatus(event, registrations, recipient);
        if (status) recipients.push(member);
    }
    if (!recipients.length) throw new ProfileError(400, 'Keine verfügbaren Empfänger für dieses Event.');
    // Membership IDs change when a person leaves. Old invitations cannot be reclaimed on rejoining.
    await setDoc(ref, { groupId: group.id, eventId, recipients: recipients.map(item => item.id), createdAt: new Date().toISOString() });
    for (const member of recipients) {
        await notifyMember({ userId: member.userId, type: 'community', sourceId: ref.id, eventKey: member.id,
            message: 'Deine Gruppe lädt dich zu einem Event ein.', target: { type: 'profile', id: 'groups' } });
    }
    return { sent: recipients.length };
}

async function removeGroupEvents(groupId, batch) {
    for (const event of (await eventRows(groupId)).docs) batch.delete(event.ref);
}

module.exports = { invitationStatus, eventOptions, visibleInvites, sendEventInvites, removeGroupEvents };
