/**
 * Registration rush: an event is announced and everyone clicks at the same
 * moment. Two fresh test events: one with limited places, one with role slots
 * (Tank is scarce; a role above 100 places is split into `Schaden 2`, …, at
 * most 1000 slot places). All virtual users log in first, then register within the
 * same few milliseconds. Some change their mind and unregister (the waitlist
 * moves up, with offers B-15), some register again. Then the doors open:
 * everyone checks in at once with the code. At the end the teardown checks
 * that nothing is overbooked, nobody is registered twice and no place got
 * lost, and deletes both events (KEEP_EVENTS=1 keeps them).
 *
 *   k6 run loadtest/rush.js                                   # 200 members, 50 places
 *   k6 run -e USERS=1000 -e CAPACITY=300 loadtest/rush.js
 *   k6 run -e CHURN=0.5 loadtest/rush.js                      # many change their mind
 *   k6 run -e CHECKIN=0 loadtest/rush.js                      # without the check-in rush
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import {
    login, vuAccount, get, send, expectStatus, envNumber, createTestEvent, deleteTestEvent, pick
} from './lib/dems.js';
import { checkEventIntegrity } from './lib/integrity.js';
import { raidSlots } from './lib/rules.js';

const USERS = envNumber('USERS', 200);
const CAPACITY = Math.max(3, envNumber('CAPACITY', 50));
const CHURN = Math.min(1, envNumber('CHURN', 0.2));
const CHECKIN = __ENV.CHECKIN !== '0';
// Time for every VU to log in before the common moment (about 20 logins per second and more)
const LEAD_SECONDS = envNumber('LEAD_SECONDS', Math.ceil(10 + USERS / 20));
// Pause between the registration rush and the check-in rush
const DOORS_SECONDS = envNumber('DOORS_SECONDS', 20);

const REGISTER = 'POST /api/events/:id/register';

export const options = {
    noCookiesReset: true,
    setupTimeout: '2m',
    teardownTimeout: '5m',
    scenarios: {
        rush: { executor: 'per-vu-iterations', vus: USERS, iterations: 1, maxDuration: `${LEAD_SECONDS + DOORS_SECONDS + 300}s` }
    },
    thresholds: {
        integrity_errors: ['count==0'],
        http_req_failed: ['rate<0.01'],
        [`http_req_duration{name:${REGISTER}}`]: ['p(95)<1000', 'p(99)<3000'],
        'http_req_duration{name:POST /api/events/:id/checkin}': ['p(95)<1000'],
        checks: ['rate>0.99']
    }
};

export function setup() {
    login('admin');
    const slots = raidSlots(CAPACITY);
    const open = createTestEvent({ title: 'Lasttest Ansturm', maxParticipants: CAPACITY });
    let raid;
    try {
        raid = createTestEvent({ title: 'Lasttest Raid', slots: slots.map(({ name, capacity }) => ({ name, capacity })) });
    } catch (err) {
        // teardown does not run after a failed setup: remove the first event here
        deleteTestEvent(open.id);
        throw err;
    }
    let checkinCode = '';
    if (CHECKIN) {
        const res = send('POST', `/api/admin/events/${open.id}/generate-checkin`, {}, 'POST /api/admin/events/:id/generate-checkin');
        expectStatus(res, 200, 'check-in code');
        checkinCode = res.status === 200 ? res.json('code') : '';
    }
    const goAt = Date.now() + LEAD_SECONDS * 1000;
    // The server gives the slots their ids; the names are unique
    const roleOf = new Map(slots.map((slot) => [slot.name, slot.role]));
    const slotIds = { tank: [], heal: [], dps: [] };
    raid.slots.forEach((slot) => slotIds[roleOf.get(slot.name)].push(slot.id));
    const places = (role) => slots.filter((slot) => slot.role === role).reduce((sum, slot) => sum + slot.capacity, 0);
    console.log(`rush: ${USERS} members, ${CAPACITY} places, slots ${places('tank')}/${places('heal')}/${places('dps')} in ${slots.length} slots, registration at +${LEAD_SECONDS}s`);
    return { openId: open.id, raidId: raid.id, slotIds, checkinCode, goAt };
}

/** Sleep until the given epoch milliseconds; warn once when a VU came too late. */
function waitUntil(epochMs, what) {
    const seconds = (epochMs - Date.now()) / 1000;
    if (seconds > 0) {
        sleep(seconds);
    } else if (seconds < -1) {
        console.warn(`VU ${exec.vu.idInTest} came ${(-seconds).toFixed(1)}s late for ${what}: raise LEAD_SECONDS`);
    }
}

export default function (data) {
    login(vuAccount());
    // The event page is open while the member waits for the button
    expectStatus(get(`/api/events/${data.openId}`, 'GET /api/events/:id'), 200, 'event page');

    waitUntil(data.goAt, 'the registration rush');
    const first = send('POST', `/api/events/${data.openId}/register`, {}, REGISTER);
    expectStatus(first, 200, 'register (places)');

    // Slot wishes: Tank is popular and scarce, with Schaden as fallback
    const { tank, heal, dps } = data.slotIds;
    const wish = Math.random();
    const slotChoice = wish < 0.4 ? { slotId: pick(tank), altSlotIds: [pick(dps)] }
        : wish < 0.6 ? { slotId: pick(heal), altSlotIds: [] } : { slotId: pick(dps), altSlotIds: [] };
    expectStatus(send('POST', `/api/events/${data.raidId}/register`, slotChoice, REGISTER), 200, 'register (slots)');

    // Change of mind: frees a place, the oldest waiting member gets it (or an offer)
    if (Math.random() < CHURN) {
        sleep(Math.random() * 5);
        expectStatus(send('DELETE', `/api/events/${data.openId}/register`, undefined, 'DELETE /api/events/:id/register'), 200, 'unregister');
        if (Math.random() < 0.5) {
            sleep(Math.random() * 5);
            expectStatus(send('POST', `/api/events/${data.openId}/register`, {}, REGISTER), 200, 're-register');
        }
    }
    expectStatus(get(`/api/events/${data.openId}/my-registration`, 'GET /api/events/:id/my-registration'), 200, 'own status');

    if (!data.checkinCode) return;
    // Doors open: accepted members check in at once (badges plugin hook registration.checkedIn);
    // waiting members get 400 „Keine akzeptierte Anmeldung gefunden.“, which is right
    waitUntil(data.goAt + DOORS_SECONDS * 1000, 'the check-in rush');
    const mine = get(`/api/events/${data.openId}/my-registration`, 'GET /api/events/:id/my-registration');
    const accepted = mine.status === 200 && mine.json('status') === 'accepted';
    const checkin = send('POST', `/api/events/${data.openId}/checkin`, { code: data.checkinCode }, 'POST /api/events/:id/checkin', {
        responseCallback: http.expectedStatuses(200, 400)
    });
    check(checkin, {
        'check-in: accepted members get in, others are refused': (res) => (accepted ? res.status === 200 : res.status === 400)
    });
}

export function teardown(data) {
    login('admin');
    const open = checkEventIntegrity(data.openId, 'places event');
    const raid = checkEventIntegrity(data.raidId, 'slot event');
    console.log(`places event: ${open.occupying} hold a place, ${open.waitlisted} wait (${open.total} registrations)`);
    console.log(`slot event: ${raid.occupying} hold a place, ${raid.waitlisted} wait (${raid.total} registrations)`);
    if (data.checkinCode) {
        const stats = get(`/api/admin/events/${data.openId}/checkin-stats`, 'GET /api/admin/events/:id/checkin-stats');
        if (stats.status === 200) console.log(`check-in: ${stats.json('checkedIn')} of ${stats.json('total')} checked in`);
    }
    deleteTestEvent(data.openId);
    deleteTestEvent(data.raidId);
}
