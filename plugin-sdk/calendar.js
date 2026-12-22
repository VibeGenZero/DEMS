/** Pure calendar helpers for plugins. Never expose a member's calendar. */
const { getTimezone } = require('../utils/timezone');
const { parseLocalDateTime } = require('../utils/localDateTime');

/** Null for invalid strings, unknown zones and non-existent local times. */
function fromLocal(value, zone = getTimezone()) {
    if (typeof value !== 'string' || typeof zone !== 'string' || zone.length > 64) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(value);
    if (!match) return null;
    try {
        return parseLocalDateTime(match[3] + '.' + match[2] + '.' + match[1] + ' ' + match[4], zone)?.toISOString() || null;
    } catch {
        return null;
    }
}

module.exports = Object.freeze({ zone: getTimezone, fromLocal });
