/**
 * Bulk data for load tests (docs/wiki/ops/load-testing.md): many past and
 * upcoming events with registrations and comments of the load-test accounts.
 *
 * DEMS filters every query in memory (db/documentStore.js reads the whole
 * collection), so response times grow with the stored amount. A load test on
 * the small seed alone is too optimistic; `npm run dev:volume` (dev/volume.js)
 * writes this data first. Pure function: same input, same documents and ids,
 * so a second run overwrites instead of doubling.
 */
const { LOAD_USER_MAX, findLoadTestPersona, defaultAvatar } = require('./mockGuild');
const { createClock, buildEvent, buildRegistration } = require('./seedData');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Every fifth event lies ahead, the others spread over the last two years
const UPCOMING_EVERY = 5;
const HISTORY_DAYS = 730;

const COMMENT_TEXTS = [
    'Bin dabei, freu mich!',
    'Wann ist Treffpunkt?',
    'Kann leider erst eine halbe Stunde später.',
    'Danke fürs Organisieren!',
    'Gibt es noch freie Plätze?'
];

/**
 * Whole number in a range, else an error naming the option.
 */
function wholeNumber(name, value, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(`${name} muss eine ganze Zahl von ${min} bis ${max} sein (ist: ${value}).`);
    }
    return value;
}

/**
 * Build the volume documents.
 *
 * @param {Object} [options]
 * @param {number} [options.events] -> Number of events (1 in 5 upcoming).
 * @param {number} [options.perEvent] -> Registrations per event, each by another account (≤ users).
 * @param {number} [options.users] -> Load-test accounts that get a profile (≤ LOAD_USER_MAX).
 * @param {number} [options.commentsPerEvent] -> Comments per event.
 * @param {Date} [options.now] -> Reference time.
 * @returns {{ users: Object, events: Object, registrations: Object, comments: Object }} -> Documents by id per collection.
 */
function buildVolumeData({ events = 200, perEvent = 40, users = 1000, commentsPerEvent = 3, now = new Date() } = {}) {
    wholeNumber('events', events, 1, 100000);
    wholeNumber('users', users, 1, LOAD_USER_MAX);
    wholeNumber('perEvent', perEvent, 0, users);
    wholeNumber('commentsPerEvent', commentsPerEvent, 0, 1000);

    const clock = createClock(now);
    const accounts = Array.from({ length: users }, (_, index) => findLoadTestPersona(`load-${index + 1}`));

    const userDocs = Object.fromEntries(accounts.map(account => [account.userId, {
        id: account.userId,
        username: account.username,
        displayName: account.displayName,
        avatar: defaultAvatar(account.userId),
        acceptInvitations: true,
        createdAt: clock.offset(-(HISTORY_DAYS + 30) * DAY),
        updatedAt: clock.offset(-(HISTORY_DAYS + 30) * DAY)
    }]));

    const eventDocs = {};
    const registrationDocs = {};
    const commentDocs = {};

    for (let n = 1; n <= events; n++) {
        const eventId = `volume-event-${n}`;
        const upcoming = n % UPCOMING_EVERY === 0;
        const startMs = upcoming
            ? now.getTime() + (1 + (n / UPCOMING_EVERY) % 60) * DAY
            : now.getTime() - (1 + Math.floor((n * HISTORY_DAYS) / events)) * DAY;
        const start = new Date(startMs).toISOString();
        // History happened before the start, but never after now (upcoming events)
        const anchorMs = Math.min(startMs, now.getTime());
        // Upcoming events keep free places for the load tests; past ones were full or without a limit
        const maxParticipants = upcoming ? perEvent + Math.max(2, Math.ceil(perEvent / 4)) : (n % 3 === 0 ? 0 : perEvent);

        eventDocs[eventId] = buildEvent(clock, {
            title: `Volumen-Event ${n}`,
            description: 'Massendaten für Lasttests (npm run dev:volume). `npm run dev:reset` entfernt sie.',
            maxParticipants,
            startDate: start,
            endDate: new Date(startMs + 3 * HOUR).toISOString(),
            status: upcoming ? 'active' : 'archived',
            createdAt: new Date(anchorMs - 14 * DAY).toISOString()
        });

        for (let k = 0; k < perEvent; k++) {
            // Consecutive accounts (mod users): never the same account twice in one event
            const account = accounts[(n * perEvent + k) % users];
            const checkedIn = !upcoming && k % 3 !== 0;
            registrationDocs[`volume-reg-${n}-${k + 1}`] = buildRegistration(clock, eventId, account, {
                // One minute apart in registration order, the last one two days before the anchor
                createdAt: new Date(anchorMs - 2 * DAY - (perEvent - k) * MINUTE).toISOString(),
                ...(checkedIn ? { checkedIn: true, checkedInAt: new Date(startMs + (k % 30) * MINUTE).toISOString() } : {})
            });
        }

        for (let c = 0; c < commentsPerEvent; c++) {
            const account = accounts[(n + c) % users];
            commentDocs[`volume-comment-${n}-${c + 1}`] = {
                eventId,
                userId: account.userId,
                userName: account.displayName,
                userAvatar: defaultAvatar(account.userId),
                text: COMMENT_TEXTS[(n + c) % COMMENT_TEXTS.length],
                isAdmin: false,
                replyTo: null,
                createdAt: new Date(anchorMs - (commentsPerEvent - c) * MINUTE).toISOString()
            };
        }
    }

    return { users: userDocs, events: eventDocs, registrations: registrationDocs, comments: commentDocs };
}

module.exports = { buildVolumeData };
