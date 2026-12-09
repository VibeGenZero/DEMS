/**
 * Mixed operation: everything at once, like an evening before a big event.
 * Members browse, others register and unregister for a fresh test event
 * (waitlist moves), comment, vote in polls and ask the event assistant
 * (mock AI), while two admins keep their dashboards open. With a long
 * DURATION this is the soak test: watch memory, response times and the
 * database over hours. The teardown checks the test event's registrations
 * and deletes it.
 *
 *   k6 run loadtest/mixed.js                               # 10 min, ~60 members
 *   k6 run -e VUS=150 -e DURATION=30m loadtest/mixed.js
 *   k6 run -e DURATION=3h loadtest/mixed.js                # soak
 */
import { group } from 'k6';
import {
    login, vuAccount, openApp, envNumber, think, createTestEvent, deleteTestEvent
} from './lib/dems.js';
import { browseRound, toggleRegistration, commentRound, voteRound, askRound, adminRound } from './lib/flows.js';
import { checkEventIntegrity } from './lib/integrity.js';

const VUS = envNumber('VUS', 60);
const DURATION = __ENV.DURATION || '10m';
const CAPACITY = envNumber('CAPACITY', Math.max(5, Math.round(VUS / 4)));
// Registrations and unregistrations per minute, all members together
const REG_PER_MINUTE = envNumber('REG_PER_MINUTE', 60);

const share = (part) => Math.max(1, Math.round(VUS * part));
const ramp = (target) => [{ duration: '1m', target }, { duration: DURATION, target }, { duration: '30s', target: 0 }];

export const options = {
    noCookiesReset: true,
    setupTimeout: '1m',
    teardownTimeout: '3m',
    scenarios: {
        browsing: { executor: 'ramping-vus', startVUs: 0, stages: ramp(share(0.6)), gracefulRampDown: '30s', exec: 'browsing' },
        registering: {
            executor: 'constant-arrival-rate',
            rate: REG_PER_MINUTE,
            timeUnit: '1m',
            duration: DURATION,
            startTime: '1m',
            preAllocatedVUs: share(0.2),
            maxVUs: share(0.4),
            exec: 'registering'
        },
        social: { executor: 'ramping-vus', startVUs: 0, stages: ramp(share(0.15)), gracefulRampDown: '30s', exec: 'social' },
        assistant: { executor: 'ramping-vus', startVUs: 0, stages: ramp(share(0.05)), gracefulRampDown: '60s', exec: 'assistant' },
        admins: { executor: 'ramping-vus', startVUs: 0, stages: ramp(2), gracefulRampDown: '30s', exec: 'admins' }
    },
    thresholds: {
        integrity_errors: ['count==0'],
        http_req_failed: ['rate<0.01'],
        'http_req_duration{kind:api}': ['p(95)<500', 'p(99)<2000'],
        'http_req_duration{name:POST /api/events/:id/register}': ['p(95)<800'],
        checks: ['rate>0.99']
    }
};

export function setup() {
    login('admin');
    const event = createTestEvent({ title: 'Lasttest Mischbetrieb', maxParticipants: CAPACITY });
    console.log(`mixed: ~${VUS} users for ${DURATION}, test event with ${CAPACITY} places, ${REG_PER_MINUTE} registration changes per minute`);
    return { eventId: event.id };
}

// Per-VU state: logged in once, own registration on the test event
let ready = false;
let registered = false;

/** Log in as the VU's own account (or the admin) once. */
function ensureLogin(personaId) {
    if (ready) return;
    login(personaId || vuAccount());
    if (!personaId) group('first visit', openApp);
    ready = true;
}

export function browsing() {
    ensureLogin();
    browseRound();
}

export function registering(data) {
    ensureLogin();
    registered = toggleRegistration(data.eventId, registered);
}

export function social(data) {
    ensureLogin();
    if (Math.random() < 0.5) commentRound(data.eventId);
    else voteRound();
    think(10, 30);
}

export function assistant(data) {
    ensureLogin();
    askRound(data.eventId);
    think(20, 60);
}

export function admins(data) {
    ensureLogin('admin');
    adminRound(data.eventId);
}

export function teardown(data) {
    login('admin');
    const counts = checkEventIntegrity(data.eventId, 'mixed test event');
    console.log(`test event: ${counts.occupying} hold a place, ${counts.waitlisted} wait (${counts.total} registrations)`);
    deleteTestEvent(data.eventId);
}
