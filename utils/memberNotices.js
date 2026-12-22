/** Best-effort follow-ups. A notification never decides whether its source succeeded. */
async function notifyMember(notice, now = new Date()) {
    let id = null;
    let immediate = false;
    try {
        const plan = await require('./notificationDelivery').prepareDelivery(notice, now);
        immediate = plan.immediate;
        if (plan.web) id = await require('./inbox').storeNotification(notice, now);
        if (immediate && ['comment', 'news', 'community'].includes(notice.type)) {
            await require('./botSettings').sendAutomaticDM(notice.userId, notice.message);
        }
    } catch (error) {
        console.error('Inbox delivery failed:', error.message);
    }
    return { id, immediate };
}

const REGISTRATION_TEXT = {
    accepted: 'Deine Anmeldung wurde bestätigt.',
    pending: 'Deine Anmeldung wartet auf Bestätigung.',
    rejected: 'Deine Anmeldung wurde abgelehnt.',
    waitlisted: 'Du stehst auf der Warteliste.',
    offered: 'Für dich ist ein Platz frei. Bestätige das Angebot rechtzeitig.',
    expired: 'Das Angebot für einen Platz ist abgelaufen.',
    tentative: 'Du bist als „Vielleicht“ eingetragen.'
};

async function registrationNotice({ userId, registrationId, eventId, event, status, expiresAt, transition = 'created', discord = true }) {
    if (!registrationId || !Object.hasOwn(REGISTRATION_TEXT, status)) return { immediate: true };
    const type = ['waitlisted', 'offered', 'expired'].includes(status) ? 'waitlist' : 'registration';
    return notifyMember({
        userId, type, sourceId: registrationId, eventKey: transition + ':' + status, expiresAt, discord,
        message: `${event.title || 'Event'} – ${REGISTRATION_TEXT[status]}`,
        target: { type: 'event', id: eventId }
    });
}

async function eventNotices(userIds, eventId, type, eventKey, message, now) {
    const direct = new Set();
    for (const userId of new Set(userIds)) {
        const plan = await notifyMember({ userId, type, sourceId: eventId, eventKey, message, target: { type: 'event', id: eventId } }, now);
        if (plan.immediate) direct.add(userId);
    }
    return direct;
}

async function notifyReply(id, comment) {
    if (typeof comment.replyTo !== 'string' || !comment.replyTo) return;
    try {
        const { db, doc, getDoc } = require('../firebaseAdmin');
        const parent = await getDoc(doc(db, 'comments', comment.replyTo));
        if (!parent.exists()) return;
        const { eventId, userId } = parent.data();
        if (eventId !== comment.eventId || userId === comment.userId) return;
        await notifyMember({
            userId, type: 'comment', sourceId: comment.replyTo, eventKey: comment.discordMessageId || id,
            message: `${comment.userName} hat auf deinen Kommentar geantwortet.`,
            target: { type: 'comment', id }
        });
    } catch (error) {
        console.error('Comment reply notice failed:', error.message);
    }
}

module.exports = { notifyMember, registrationNotice, eventNotices, notifyReply };
