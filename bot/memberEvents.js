/** Re-read member-facing events before using IDs from old Discord messages or modals. */
const { db, doc, getDoc } = require('../firebaseAdmin');
const { isHiddenEvent } = require('../utils/eventListing');

/** @param {string} id -> Event ID from a Discord interaction.
 * @returns {Promise<object|null>} -> A private event is indistinguishable from a deleted one.
 */
async function loadMemberEvent(id) {
    const event = (await getDoc(doc(db, 'events', id))).data();
    return event && !isHiddenEvent(event) ? event : null;
}

/** @param {object} event -> Event returned by the leave service.
 * @returns {string} -> Members can still leave without disclosing a newly private title.
 */
function departureTitle(event) {
    return !isHiddenEvent(event) && event?.title || 'dem Event';
}

module.exports = { loadMemberEvent, departureTitle };
