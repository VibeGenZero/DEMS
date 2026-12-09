/**
 * Shared helpers of the k6 load tests (docs/wiki/ops/load-testing.md).
 *
 * These files run in k6 (Go runtime with ES modules), not in Node: only
 * `k6/*` imports, no npm packages, no `require`. They drive DEMS in dev mock
 * mode (`npm run dev:mock`), where `/auth/dev-login/load-<n>` logs in a
 * generated member account (dev/mockGuild.js) without Discord.
 */
import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import exec from 'k6/execution';
import { LOAD_USER_MAX } from './rules.js';

export { LOAD_USER_MAX };

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

// Module scope is per VU in k6: every virtual user keeps its own token
let csrfToken = '';

/**
 * Positive number from an environment variable (`k6 run -e NAME=value`).
 *
 * @param {string} name -> Variable name.
 * @param {number} fallback -> Value when unset or invalid.
 * @returns {number}
 */
export function envNumber(name, fallback) {
    const raw = __ENV[name];
    if (raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Load-test account of the current virtual user: VU 1 → load-1 (+ USER_OFFSET).
 * Separate runs at the same time use separate ranges, e.g. USER_OFFSET=2000.
 *
 * @param {number} [offset] -> Added to the VU number on top of USER_OFFSET.
 * @returns {string} -> Login id like `load-17`.
 */
export function vuAccount(offset = 0) {
    const n = envNumber('USER_OFFSET', 0) + offset + exec.vu.idInTest;
    if (n < 1 || n > LOAD_USER_MAX) {
        fail(`no load-test account load-${n}: VUs + USER_OFFSET must stay within 1..${LOAD_USER_MAX}`);
    }
    return `load-${n}`;
}

/**
 * Log in through the mock login (persona id or `load-<n>`), fetch the CSRF
 * token and accept a privacy policy that waits for consent.
 *
 * @param {string} personaId -> `admin`, `raider`, `member`, `newbie` or `load-<n>`.
 */
export function login(personaId) {
    http.cookieJar().clear(BASE_URL);
    const res = http.get(`${BASE_URL}/auth/dev-login/${personaId}`, { redirects: 0, tags: { name: 'GET /auth/dev-login/:id' } });
    if (res.status === 0) {
        // No HTTP answer at all: refused or reset before DEMS saw the request
        fail(`login as ${personaId}: no connection to ${BASE_URL} (${res.error || 'no answer'}). Does DEMS run there? `
            + 'If only some logins fail with "connection reset by peer", the accept queue of the OS is full: '
            + 'macOS allows 128 waiting connections (sudo sysctl -w kern.ipc.somaxconn=1024, then restart DEMS).');
    }
    if (res.status !== 302 || res.headers.Location !== '/#events') {
        fail(`login as ${personaId} failed (${res.status} → ${res.headers.Location || '-'}): does DEMS run with DEV_MOCK=true at ${BASE_URL}? Maintenance mode blocks member logins.`);
    }
    csrfToken = http.get(`${BASE_URL}/api/csrf-token`, { tags: { name: 'GET /api/csrf-token' } }).json('token');

    const me = http.get(`${BASE_URL}/auth/me`, { tags: { name: 'GET /auth/me' } }).json();
    if (me && me.privacyRequired) {
        send('POST', '/api/user/privacy/accept', { version: me.privacyVersion }, 'POST /api/user/privacy/accept');
    }
}

/**
 * GET a DEMS path. `name` groups URLs with ids into one metric (`/api/events/:id`).
 *
 * @param {string} path -> Path below BASE_URL.
 * @param {string} [name] -> Metric name, defaults to `GET <path>`.
 * @param {Object} [params] -> Further k6 request params.
 * @returns {Object} -> k6 response.
 */
export function get(path, name, params = {}) {
    return http.get(`${BASE_URL}${path}`, { ...params, tags: { name: name || `GET ${path}`, kind: kindOf(path), ...(params.tags || {}) } });
}

/**
 * Several GETs at once, like a browser loading a page.
 *
 * @param {Array<[string, string]>} requests -> `[path, name]` pairs (name optional).
 * @returns {Object[]} -> k6 responses in the same order.
 */
export function getAll(requests) {
    return http.batch(requests.map(([path, name]) => ['GET', `${BASE_URL}${path}`, null, {
        tags: { name: name || `GET ${path}`, kind: kindOf(path) }
    }]));
}

/** `api` for the REST API and logins, `static` for files: separate thresholds. */
function kindOf(path) {
    return path.startsWith('/api/') || path.startsWith('/auth/') ? 'api' : 'static';
}

/**
 * Mutating JSON request with the session's CSRF token.
 *
 * @param {string} method -> POST, PUT or DELETE.
 * @param {string} path -> Path below BASE_URL.
 * @param {Object} [body] -> JSON body.
 * @param {string} [name] -> Metric name, defaults to `<method> <path>`.
 * @param {Object} [params] -> Further k6 request params.
 * @returns {Object} -> k6 response.
 */
export function send(method, path, body, name, params = {}) {
    return http.request(method, `${BASE_URL}${path}`, body === undefined ? null : JSON.stringify(body), {
        ...params,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrfToken, ...(params.headers || {}) },
        tags: { name: name || `${method} ${path}`, kind: kindOf(path), ...(params.tags || {}) }
    });
}

/**
 * Several mutating JSON requests at the same moment (e.g. a double click).
 *
 * @param {Array<[string, string, Object, string]>} requests -> `[method, path, body, name]`.
 * @param {Object} [params] -> Further k6 request params for every request.
 * @returns {Object[]} -> k6 responses in the same order.
 */
export function sendAll(requests, params = {}) {
    return http.batch(requests.map(([method, path, body, name]) => [method, `${BASE_URL}${path}`, body === undefined ? null : JSON.stringify(body), {
        ...params,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrfToken },
        tags: { name: name || `${method} ${path}`, kind: kindOf(path) }
    }]));
}

/** Files a first visit loads before the SPA asks the API (public/index.html). */
export const APP_SHELL = [
    ['/', 'GET / (index.html)'],
    ['/js/main.js'],
    ['/css/tokens.css?v=3', 'GET /css/tokens.css'],
    ['/css/components.css?v=3', 'GET /css/components.css'],
    ['/css/style.css?v=3', 'GET /css/style.css'],
    ['/theme.css'],
    ['/vendor/bootstrap/bootstrap.min.css'],
    ['/vendor/bootstrap/bootstrap.bundle.min.js']
];

/** API calls of the SPA on every page load (core/boot.js, core/plugins.js, core/updates.js). */
export const BOOT_CALLS = [
    ['/auth/me'],
    ['/api/server-info'],
    ['/api/plugins'],
    ['/api/updates']
];

/**
 * A first visit: app files and the boot calls of the SPA.
 */
export function openApp() {
    getAll(APP_SHELL).forEach((res, index) => expectStatus(res, 200, `app file ${APP_SHELL[index][0]}`));
    getAll(BOOT_CALLS).forEach((res, index) => expectStatus(res, 200, `boot call ${BOOT_CALLS[index][0]}`));
}

/**
 * k6 check that the status is one of the expected ones.
 *
 * @param {Object} res -> k6 response.
 * @param {number|number[]} statuses -> Expected status codes.
 * @param {string} label -> Check name.
 * @returns {boolean}
 */
export function expectStatus(res, statuses, label) {
    const list = Array.isArray(statuses) ? statuses : [statuses];
    return check(res, { [`${label} → ${list.join('/')}`]: (r) => list.includes(r.status) });
}

/**
 * Pause like a reading member. THINK=0 switches pauses off (pure throughput).
 *
 * @param {number} min -> Shortest pause in seconds.
 * @param {number} max -> Longest pause in seconds.
 */
export function think(min = 1, max = 4) {
    const factor = envNumber('THINK', 1);
    if (factor > 0) sleep((min + Math.random() * (max - min)) * factor);
}

/**
 * Create an active event as admin (call after login('admin')).
 *
 * @param {Object} fields -> Fields on top of the defaults (title, maxParticipants, slots, …).
 * @returns {Object} -> Stored event with `id`.
 */
export function createTestEvent(fields = {}) {
    const start = new Date(Date.now() + 7 * DAY_MS);
    const res = send('POST', '/api/admin/events', {
        title: `Lasttest ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
        description: 'Automatisch vom Lasttest angelegt (loadtest/) und am Ende wieder gelöscht.',
        status: 'active',
        accessMode: 'open',
        approvalMode: 'instant',
        startDate: start.toISOString(),
        endDate: new Date(start.getTime() + 3 * HOUR_MS).toISOString(),
        ...fields
    }, 'POST /api/admin/events');
    if (res.status !== 200) fail(`could not create the test event: ${res.status} ${res.body}`);
    return res.json();
}

/**
 * Delete a test event with its registrations (as admin), unless KEEP_EVENTS=1.
 *
 * @param {string} eventId -> Event id.
 */
export function deleteTestEvent(eventId) {
    if (__ENV.KEEP_EVENTS === '1') {
        console.log(`KEEP_EVENTS=1: test event ${eventId} stays (${BASE_URL}/#event/${eventId})`);
        return;
    }
    expectStatus(send('DELETE', `/api/admin/events/${eventId}`, undefined, 'DELETE /api/admin/events/:id'), 200, 'delete test event');
}

/**
 * Upcoming active events as a member sees them.
 *
 * @returns {Array<Object>}
 */
export function upcomingEvents() {
    const res = get('/api/events?upcoming=1&limit=100', 'GET /api/events');
    expectStatus(res, 200, 'event list');
    return res.status === 200 ? (res.json('data') || []) : [];
}

/** Random element of a non-empty array. */
export const pick = (items) => items[Math.floor(Math.random() * items.length)];

/**
 * Stages of a load profile for ramping-vus.
 *
 * @param {string} profile -> load, stress, spike or soak.
 * @param {number} vus -> Target virtual users (stress goes up to 3×).
 * @returns {Array<Object>}
 */
export function stagesFor(profile, vus) {
    const duration = __ENV.DURATION || '';
    switch (profile) {
    case 'smoke':
        return [{ duration: duration || '30s', target: 1 }];
    case 'stress':
        // Step up beyond the expected load until something gives way
        return [
            { duration: '1m', target: vus },
            { duration: '2m', target: vus },
            { duration: '1m', target: vus * 2 },
            { duration: '2m', target: vus * 2 },
            { duration: '1m', target: vus * 3 },
            { duration: '2m', target: vus * 3 },
            { duration: '1m', target: 0 }
        ];
    case 'spike':
        // Announcement in Discord: from nothing to everyone within seconds
        return [
            { duration: '10s', target: Math.max(1, Math.round(vus / 10)) },
            { duration: '10s', target: vus },
            { duration: duration || '1m', target: vus },
            { duration: '20s', target: 0 }
        ];
    case 'soak':
        // Medium load over hours: memory leaks, growing sessions, slow queries
        return [
            { duration: '2m', target: vus },
            { duration: duration || '1h', target: vus },
            { duration: '2m', target: 0 }
        ];
    default:
        return [
            { duration: '30s', target: vus },
            { duration: duration || '3m', target: vus },
            { duration: '30s', target: 0 }
        ];
    }
}
