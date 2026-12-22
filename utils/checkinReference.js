/** A temporary scan reference is unrelated to the manual check-in code. Restart revokes it. */
const { randomUUID } = require('node:crypto');
const { buildEventUrl } = require('./eventUrl');
const { eventEndTime } = require('./eventListing');
const references = new Map();
const ttl = 120000;

function issueReference(eventId, event, now = new Date()) {
    const until = Math.min(now.getTime() + ttl, eventEndTime(event)?.getTime() || 0);
    if (until <= now.getTime()) return null;
    const token = randomUUID();
    for (const [id, row] of references) if (row.until <= now.getTime()) references.delete(id);
    references.set(eventId, { token, until });
    return { token, expiresAt: new Date(until).toISOString(), url: buildEventUrl(eventId) + '/checkin/' + token };
}

function validReference(eventId, token, now = new Date()) {
    const entry = references.get(eventId);
    return Boolean(entry && token === entry.token && now.getTime() < entry.until);
}

function revokeReference(eventId) {
    references.delete(eventId);
}

module.exports = { issueReference, validReference, revokeReference };
