/**
 * Pure rules of the k6 load tests: no `k6/*` import, so Node loads this file
 * too (test/loadtestRules.test.js) and checks the copied limits against the
 * server and the plugin.
 */

/** Highest load-test account number (LOAD_USER_MAX in dev/mockGuild.js). */
export const LOAD_USER_MAX = 5000;

/** Open ideas per member (MAX_OPEN in plugins/event-submissions/rules.js). */
export const MAX_OPEN_IDEAS = 3;

/** Idea statuses that count towards MAX_OPEN_IDEAS (OPEN_STATUSES there). */
export const OPEN_IDEA_STATUSES = ['open', 'planning'];

// Slot editor limits (MAX_SLOTS, SLOT_CAPACITY_MAX in utils/slotService.js)
const MAX_SLOTS = 10;
const SLOT_CAPACITY_MAX = 100;

/**
 * Split `places` into slots of at most SLOT_CAPACITY_MAX: `Schaden`,
 * `Schaden 2`, … with nearly equal sizes.
 */
function splitRole(role, name, places) {
    const count = Math.ceil(places / SLOT_CAPACITY_MAX);
    const base = Math.floor(places / count);
    return Array.from({ length: count }, (_, index) => ({
        role,
        name: index === 0 ? name : `${name} ${index + 1}`,
        capacity: base + (index < places % count ? 1 : 0)
    }));
}

/**
 * Role slots of the rush's slot event: Tank 10 %, Heiler 20 %, Schaden the
 * rest. A role larger than one slot is split; the whole event holds at most
 * MAX_SLOTS × SLOT_CAPACITY_MAX (1000) places.
 *
 * @param {number} capacity -> Wished places (at least 3).
 * @returns {Array<{ role: string, name: string, capacity: number }>} -> Slots; send only name and capacity.
 */
export function raidSlots(capacity) {
    const total = Math.min(Math.max(3, Math.floor(capacity)), MAX_SLOTS * SLOT_CAPACITY_MAX);
    const tank = Math.max(1, Math.round(total * 0.1));
    const heal = Math.max(1, Math.round(total * 0.2));
    return [
        ...splitRole('tank', 'Tank', tank),
        ...splitRole('heal', 'Heiler', heal),
        ...splitRole('dps', 'Schaden', total - tank - heal)
    ];
}

const UNIT_SECONDS = { ms: 0.001, s: 1, m: 60, h: 3600 };

/**
 * Seconds of a k6 duration like `3m`, `90s`, `1h30m` or `2m30s`.
 *
 * @param {string} text -> k6 duration.
 * @param {number} [fallback] -> Seconds when the text is no duration.
 * @returns {number} -> Whole seconds, rounded up.
 */
export function durationSeconds(text, fallback = 180) {
    const value = String(text || '');
    if (!/^(\d+(ms|s|m|h))+$/.test(value)) return fallback;
    let seconds = 0;
    for (const [, amount, unit] of value.matchAll(/(\d+)(ms|s|m|h)/g)) {
        seconds += Number(amount) * UNIT_SECONDS[unit];
    }
    return Math.ceil(seconds);
}

/**
 * Whether a member is registered after a register or unregister request.
 * A 200 means the toggle worked. Otherwise the answer may have got lost after
 * the server stored the change (timeout, 5xx): the own registration
 * (`GET /api/events/:id/my-registration`) decides, else the old state stays
 * and the next round asks again.
 *
 * @param {boolean} wasRegistered -> State before the request.
 * @param {number} status -> HTTP status of the request (0 = no answer).
 * @param {{ status: number, registered?: boolean }} [own] -> Status and `registered` of the own registration.
 * @returns {boolean}
 */
export function registeredAfter(wasRegistered, status, own) {
    if (status === 200) return !wasRegistered;
    if (own && own.status === 200 && typeof own.registered === 'boolean') return own.registered;
    return wasRegistered;
}

/**
 * Ideas that count towards the open-idea limit.
 *
 * @param {Array<{ status: string }>} ideas -> The member's ideas.
 * @returns {number}
 */
export function countOpenIdeas(ideas) {
    return (ideas || []).filter((idea) => OPEN_IDEA_STATUSES.includes(idea.status)).length;
}
