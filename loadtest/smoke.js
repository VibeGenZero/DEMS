/**
 * Smoke test: one virtual user touches every area once. Run it first: if this
 * fails, the bigger tests only measure a broken setup.
 *
 *   k6 run loadtest/smoke.js
 */
import http from 'k6/http';
import { check, group } from 'k6';
import {
    login, openApp, get, send, expectStatus, upcomingEvents,
    createTestEvent, deleteTestEvent
} from './lib/dems.js';
import { checkEventIntegrity } from './lib/integrity.js';

export const options = {
    noCookiesReset: true,
    vus: 1,
    iterations: 1,
    thresholds: {
        checks: ['rate==1'],
        http_req_failed: ['rate==0'],
        integrity_errors: ['count==0']
    }
};

export function setup() {
    login('admin');
    return { eventId: createTestEvent({ title: 'Lasttest Smoke', maxParticipants: 1 }).id };
}

export default function (data) {
    group('member reads', () => {
        login('member');
        openApp();
        const events = upcomingEvents();
        check(events, { 'seeded events listed': (list) => list.length > 0 });
        const id = events.length > 0 ? events[0].id : data.eventId;
        for (const [path, name] of [
            [`/api/events/${id}`, 'GET /api/events/:id'],
            [`/api/events/${id}/participants`, 'GET /api/events/:id/participants'],
            [`/api/events/${id}/my-registration`, 'GET /api/events/:id/my-registration'],
            [`/api/events/${id}/comments`, 'GET /api/events/:id/comments'],
            ['/api/user/profile'],
            ['/api/user/registrations'],
            ['/api/user/settings'],
            ['/api/polls']
        ]) {
            expectStatus(get(path, name), 200, name || path);
        }
    });

    group('registration round trip with waitlist', () => {
        // One place: the first account gets it, the second waits and moves up once the first leaves
        login('load-1');
        expectStatus(send('POST', `/api/events/${data.eventId}/register`, {}, 'POST /api/events/:id/register'), 200, 'first registers');
        login('load-2');
        const second = send('POST', `/api/events/${data.eventId}/register`, {}, 'POST /api/events/:id/register');
        expectStatus(second, 200, 'second registers');
        check(second, { 'second waits': (res) => res.status === 200 && res.json('status') === 'waitlisted' });
        login('load-1');
        expectStatus(send('DELETE', `/api/events/${data.eventId}/register`, undefined, 'DELETE /api/events/:id/register'), 200, 'first unregisters');
    });

    group('plugins', () => {
        // 404 = plugin switched off in System › Plugins: not an error of DEMS
        const pluginParams = { responseCallback: http.expectedStatuses(200, 404) };
        login('member');
        expectStatus(get('/api/plugins/event-submissions/mine', 'GET /api/plugins/event-submissions/mine', pluginParams), [200, 404], 'submissions plugin');
        expectStatus(get('/api/plugins/event-feedback/mine', 'GET /api/plugins/event-feedback/mine', pluginParams), [200, 404], 'feedback plugin');
    });

    group('admin reads', () => {
        login('admin');
        for (const path of ['/api/admin/stats', '/api/admin/all-events', '/api/admin/members', '/api/admin/insights?range=90', '/api/admin/audit-log', '/api/admin/plugins']) {
            expectStatus(get(path, `GET ${path.split('?')[0]}`), 200, path);
        }
    });
}

export function teardown(data) {
    login('admin');
    checkEventIntegrity(data.eventId, 'smoke event');
    deleteTestEvent(data.eventId);
}
