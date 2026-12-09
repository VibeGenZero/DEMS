/**
 * What one member or admin does in one round (k6, see lib/dems.js). The
 * scenario files combine these rounds with their own load profile.
 */
import http from 'k6/http';
import { check, group } from 'k6';
import {
    get, getAll, send, expectStatus, think, upcomingEvents, pick
} from './dems.js';
import { registeredAfter } from './rules.js';

/** Statuses a feature may answer without being broken (404 = switched off, 429 = own limit). */
const tolerated = (...statuses) => ({ responseCallback: http.expectedStatuses(...statuses) });

/**
 * Browse: event list, one event page with its parts, sometimes profile,
 * polls or a reload.
 */
export function browseRound() {
    const events = group('event list', upcomingEvents);
    think(2, 6);

    if (events.length > 0) {
        group('event page', () => {
            const id = pick(events).id;
            const [detail, participants, mine, comments] = getAll([
                [`/api/events/${id}`, 'GET /api/events/:id'],
                [`/api/events/${id}/participants`, 'GET /api/events/:id/participants'],
                [`/api/events/${id}/my-registration`, 'GET /api/events/:id/my-registration'],
                [`/api/events/${id}/comments`, 'GET /api/events/:id/comments']
            ]);
            expectStatus(detail, 200, 'event page');
            expectStatus(participants, 200, 'participants');
            expectStatus(mine, 200, 'own registration');
            expectStatus(comments, 200, 'comments');
        });
        think(3, 10);
    }

    if (Math.random() < 0.3) {
        group('profile', () => {
            for (const path of ['/api/user/profile', '/api/user/registrations']) {
                expectStatus(get(path), 200, path);
            }
        });
        think(2, 5);
    }

    if (Math.random() < 0.2) {
        group('polls', () => expectStatus(get('/api/polls'), 200, 'polls'));
        think(1, 3);
    }

    // A reload now and then runs the boot calls of the SPA again
    if (Math.random() < 0.1) {
        group('reload', () => {
            for (const path of ['/auth/me', '/api/server-info', '/api/plugins']) {
                expectStatus(get(path), 200, path);
            }
        });
    }
}

/**
 * Register for the event, or unregister when already registered. Without a
 * 200 the own registration is read again, so one lost answer (timeout, 5xx
 * after the write) does not leave this member out of step for the whole run.
 *
 * @param {string} eventId -> Event id.
 * @param {boolean} registered -> Whether this member is registered now.
 * @returns {boolean} -> Whether the member is registered afterwards.
 */
export function toggleRegistration(eventId, registered) {
    return group('register / unregister', () => {
        const res = registered
            ? send('DELETE', `/api/events/${eventId}/register`, undefined, 'DELETE /api/events/:id/register')
            : send('POST', `/api/events/${eventId}/register`, {}, 'POST /api/events/:id/register');
        expectStatus(res, 200, registered ? 'unregister' : 'register');
        if (res.status === 200) return registeredAfter(registered, res.status);
        const own = get(`/api/events/${eventId}/my-registration`, 'GET /api/events/:id/my-registration');
        return registeredAfter(registered, res.status, {
            status: own.status,
            registered: own.status === 200 ? own.json('registered') : undefined
        });
    });
}

/**
 * Read the comments of the event and write one.
 *
 * @param {string} eventId -> Event id.
 */
export function commentRound(eventId) {
    group('comments', () => {
        expectStatus(get(`/api/events/${eventId}/comments`, 'GET /api/events/:id/comments'), 200, 'read comments');
        think(3, 8);
        const res = send('POST', `/api/events/${eventId}/comments`, { text: `Lasttest-Kommentar ${new Date().toISOString()}` }, 'POST /api/events/:id/comments');
        expectStatus(res, [200, 201], 'write comment');
    });
}

/**
 * Vote on the first open poll the member may vote on (one date, „yes“).
 */
export function voteRound() {
    group('poll vote', () => {
        const list = get('/api/polls');
        expectStatus(list, 200, 'polls');
        const open = list.status === 200 ? (list.json() || []).filter((poll) => poll.status === 'open' && poll.canVote) : [];
        if (open.length === 0) return;
        const poll = get(`/api/polls/${pick(open).id}`, 'GET /api/polls/:id');
        expectStatus(poll, 200, 'poll');
        const options = poll.status === 200 ? (poll.json('options') || []) : [];
        if (options.length === 0 || !options[0].id) return;
        think(2, 5);
        const res = send('PUT', `/api/polls/${poll.json('id')}/vote`, { optionId: pick(options).id, state: pick(['yes', 'maybe', 'no']) }, 'PUT /api/polls/:id/vote');
        expectStatus(res, 200, 'vote');
    });
}

/**
 * Ask the event assistant one question. In dev mock mode the AI provider is
 * `mock` (no network, no cost): this measures DEMS, not a model. 404 = AI off,
 * 429 = the member's hourly or the daily limit (ai/limits.js), both expected.
 *
 * @param {string} eventId -> Event id.
 */
export function askRound(eventId) {
    group('event assistant', () => {
        const res = send('POST', `/api/events/${eventId}/ask`, { question: 'Wann geht es los und was muss ich mitbringen?', history: [] },
            'POST /api/events/:id/ask', { ...tolerated(200, 404, 429), timeout: '60s' });
        check(res, { 'assistant answers, is off or refuses by limit': (r) => [200, 404, 429].includes(r.status) });
    });
}

/**
 * Admin dashboard round: overview, event list, the registrations of the
 * given event, members, evaluations, audit log.
 *
 * @param {string} [eventId] -> Event whose registrations dialog is opened.
 */
export function adminRound(eventId) {
    group('admin views', () => {
        for (const path of ['/api/admin/stats', '/api/admin/all-events']) {
            expectStatus(get(path), 200, path);
        }
        think(2, 5);
        if (eventId) {
            expectStatus(get(`/api/admin/events/${eventId}/registrations?page=1&limit=50`, 'GET /api/admin/events/:id/registrations'), 200, 'registrations dialog');
            expectStatus(get(`/api/admin/events/${eventId}/checkin-stats`, 'GET /api/admin/events/:id/checkin-stats'), 200, 'check-in stats');
            think(3, 8);
        }
        expectStatus(get(pick(['/api/admin/members', '/api/admin/insights?range=90', '/api/admin/audit-log']), 'GET admin page'), 200, 'admin page');
    });
    think(5, 15);
}
