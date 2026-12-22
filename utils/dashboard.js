/**
 * Personal dashboard. The only identifiers a client needs are the target
 * event or poll ids. Never forward a registration, guest list or vote.
 */
const { parseDate, eventEndTime, isHiddenEvent } = require('./eventListing');
const { rolesAllowEntry, eligibilityError } = require('./eventRequirements');
const { zonedParts, fromZonedParts } = require('./eventSeries');
const { isPollOpen, canVote, POLL_STATUS } = require('./pollService');
const { getTimezone } = require('./timezone');

// Today and the next six local dates, even across a daylight saving change.
function weekEnd(now, timeZone) {
    const today = zonedParts(now, timeZone);
    return fromZonedParts({ ...today, day: today.day + 7, hour: 0, minute: 0, second: 0 }, timeZone);
}

function byDeadline(a, b) {
    if (!a.deadline !== !b.deadline) return a.deadline ? -1 : 1;
    return (a.deadline || '').localeCompare(b.deadline || '') || a.id.localeCompare(b.id);
}

/**
 * Project the signed-in member's participations and unanswered polls at one
 * point in time. Running events stay first, just as on the profile page.
 */
function buildDashboard({
    user, participations = [], eventsById = new Map(), polls = [], votes = [],
    now = new Date(), timeZone = getTimezone()
}) {
    const confirmed = new Map();
    const tasks = new Map();
    for (const place of participations) {
        const id = place.eventId;
        if (place.userId !== user.id || !id) continue;
        const event = eventsById.get(id);
        if (event?.status !== 'active' || isHiddenEvent(event)) continue;
        // A confirmed seat stays visible. An action must still be allowed.
        if (place.status !== 'accepted' && !rolesAllowEntry(event, user.roles)) continue;
        const end = eventEndTime(event);
        if (!end || end < now) continue;
        const title = String(event.title || 'Event');
        if (place.status === 'accepted') {
            confirmed.set(id, {
                id, type: 'event', title, startDate: parseDate(event.startDate).toISOString(), endDate: end.toISOString()
            });
        } else if (!place.asGuest && place.status === 'offered') {
            const expires = parseDate(place.offer?.expiresAt);
            if (expires && expires > now) tasks.set(id, { id, type: 'offer', title, deadline: expires.toISOString() });
        } else if (!place.asGuest && place.status === 'tentative') {
            // “Fest zusagen” remains possible until registration closes, even during the event.
            const closes = parseDate(event.registrationDeadline) || end;
            if (closes > now) tasks.set(id, { id, type: 'confirm', title, deadline: closes.toISOString() });
        }
    }

    const answered = new Set(votes.filter(vote => vote.userId === user.id).map(vote => vote.pollId));
    const pollTasks = new Map();
    for (const poll of polls) {
        if (!poll.id || answered.has(poll.id) || !isPollOpen(poll, now) || !canVote(poll, user.roles)) continue;
        pollTasks.set(poll.id, {
            id: poll.id, type: 'poll', title: String(poll.title || 'Abstimmung'),
            deadline: parseDate(poll.deadline)?.toISOString() || null
        });
    }

    const events = [...confirmed.values()].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
    const until = weekEnd(now, timeZone).toISOString();
    return {
        nextEvent: events[0] || null,
        week: events.filter(event => event.startDate < until),
        tasks: [...tasks.values(), ...pollTasks.values()].sort(byDeadline)
    };
}

/** Load places, events, open polls and personal votes in bulk. */
async function loadDashboard(user) {
    const { db, collection, getDocs, query, where } = require('../firebaseAdmin');
    const { loadUserParticipations } = require('./eventUtils');
    const [participations, events, polls, votes] = await Promise.all([
        loadUserParticipations(user.id),
        getDocs(query(collection(db, 'events'), where('status', '==', 'active'))),
        getDocs(query(collection(db, 'polls'), where('status', '==', POLL_STATUS.OPEN))),
        getDocs(query(collection(db, 'pollVotes'), where('userId', '==', user.id)))
    ]);
    const eventsById = new Map(events.docs.map(entry => [entry.id, entry.data()]));
    const dashboard = buildDashboard({
        user, participations, eventsById,
        polls: polls.docs.map(entry => ({ ...entry.data(), id: entry.id })),
        votes: votes.docs.map(entry => entry.data())
    });
    // Only actionable, unexpired entries with attendance prerequisites need the
    // authoritative check. Poll IDs may coincide with event IDs.
    const tasks = [];
    for (const task of dashboard.tasks) {
        const event = task.type !== 'poll' && eventsById.get(task.id);
        if (event?.requirements?.attended?.length && await eligibilityError(event, user)) continue;
        tasks.push(task);
    }
    return { ...dashboard, tasks };
}

module.exports = { buildDashboard, loadDashboard };
