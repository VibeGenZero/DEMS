/**
 * Consistency checks after a load test (k6, see lib/dems.js): a rush must
 * never overbook an event or a slot, never register a member twice and never
 * leave a free place while others wait. Every problem counts in the metric
 * `integrity_errors`; the scripts fail their threshold on the first one.
 */
import { check } from 'k6';
import { Counter } from 'k6/metrics';
import { get } from './dems.js';

export const integrityErrors = new Counter('integrity_errors');

// OCCUPYING_STATUSES in utils/capacity.js: these hold a place
const OCCUPYING = ['pending', 'accepted', 'offered'];

/**
 * Report problems found for one event.
 *
 * @param {string} label -> Name of the event in the output.
 * @param {string[]} problems -> Found problems (empty: all fine).
 */
function report(label, problems) {
    check(problems, { [`${label}: registrations consistent`]: (list) => list.length === 0 });
    for (const problem of problems) {
        integrityErrors.add(1);
        console.error(`INTEGRITY ${label}: ${problem}`);
    }
}

/**
 * Check the registrations of an event (call while logged in as admin).
 *
 * @param {string} eventId -> Event id.
 * @param {string} label -> Name of the event in the output.
 * @returns {Object} -> Counts `{ occupying, waitlisted, total }` for the log.
 */
export function checkEventIntegrity(eventId, label) {
    const eventRes = get(`/api/events/${eventId}`, 'GET /api/events/:id');
    const regsRes = get(`/api/admin/events/${eventId}/registrations?limit=100000`, 'GET /api/admin/events/:id/registrations');
    if (eventRes.status !== 200 || regsRes.status !== 200) {
        report(label, [`could not read the event (${eventRes.status}) or its registrations (${regsRes.status})`]);
        return { occupying: 0, waitlisted: 0, total: 0 };
    }
    const event = eventRes.json();
    const registrations = regsRes.json('data') || [];
    const problems = [];

    // One registration per member and event (`already_registered` under the event lock)
    const perUser = new Map();
    for (const registration of registrations) {
        perUser.set(registration.userId, (perUser.get(registration.userId) || 0) + 1);
    }
    const twice = [...perUser].filter(([, count]) => count > 1);
    if (twice.length > 0) problems.push(`${twice.length} member(s) registered more than once, e.g. ${twice[0][0]} ×${twice[0][1]}`);

    const occupying = registrations.filter((registration) => OCCUPYING.includes(registration.status));
    const waitlisted = registrations.filter((registration) => registration.status === 'waitlisted');
    const slots = Array.isArray(event.slots) ? event.slots : [];
    const max = Number(event.maxParticipants) || 0;

    if (slots.length > 0) {
        for (const slot of slots) {
            const taken = occupying.filter((registration) => registration.slotId === slot.id).length;
            if (taken > slot.capacity) problems.push(`slot "${slot.name}" overbooked: ${taken} of ${slot.capacity}`);
        }
        const withoutSlot = occupying.filter((registration) => !registration.slotId).length;
        if (withoutSlot > 0) problems.push(`${withoutSlot} place-holding registration(s) without a slot`);
    } else if (max > 0) {
        if (occupying.length > max) problems.push(`overbooked: ${occupying.length} of ${max} places taken`);
        // A freed place goes to the oldest waitlist entry (or is offered to it, B-15)
        if (waitlisted.length > 0 && occupying.length < max) {
            problems.push(`place lost: ${occupying.length} of ${max} taken while ${waitlisted.length} wait`);
        }
    }

    // The sentence members see must match the stored registrations (no guests in load tests)
    if (event.places) {
        if (event.places.taken !== occupying.length) problems.push(`event page says ${event.places.taken} taken, registrations say ${occupying.length}`);
        if (event.places.waitlist !== waitlisted.length) problems.push(`event page says ${event.places.waitlist} waiting, registrations say ${waitlisted.length}`);
    }

    report(label, problems);
    return { occupying: occupying.length, waitlisted: waitlisted.length, total: registrations.length };
}
