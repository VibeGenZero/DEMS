/** Shared, advisory conflict check for the signed-in member and Discord buttons. */
const { db, doc, getDoc, getDocs, query, collection, where } = require('../firebaseAdmin');
const { eventConflicts, isRegistrationClosed, isHiddenEvent } = require('./eventListing');

async function bookingConflicts(eventId, event, userId) {
    if (event.status !== 'active' || isRegistrationClosed(event)) return [];
    const registrations = await getDocs(query(collection(db, 'registrations'), where('status', '==', 'accepted')));
    const ids = new Set();
    for (const snap of registrations.docs) {
        const booking = snap.data();
        if (booking.eventId === eventId) continue;
        if (booking.userId === userId || (Array.isArray(booking.guests) && booking.guests.includes(userId))) ids.add(booking.eventId);
    }
    const entries = [];
    for (const id of ids) {
        const snap = await getDoc(doc(db, 'events', id));
        if (!snap.exists() || snap.data().status !== 'active' || isHiddenEvent(snap.data())) continue;
        const { title, startDate, endDate } = snap.data();
        entries.push({ id, title, startDate, endDate, myStatus: 'accepted' });
    }
    return eventConflicts({ id: eventId, startDate: event.startDate, endDate: event.endDate }, entries);
}

module.exports = { bookingConflicts };
