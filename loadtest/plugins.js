/**
 * Plugins under load: members load the client files of the switched-on
 * plugins and use them (event ideas of „Event-Vorschläge“, own feedback of
 * „Event-Feedback“), one admin opens the plugin views meanwhile. Each member
 * also sends five ideas at the same moment: the plugin allows three open ideas
 * per member, so a race must never let more through. Members withdraw their
 * ideas again at the end of each round.
 *
 * Plugins switched off in System › Plugins answer 404 and are skipped.
 *
 *   k6 run loadtest/plugins.js
 *   k6 run -e VUS=100 -e DURATION=10m loadtest/plugins.js
 */
import http from 'k6/http';
import { check, group } from 'k6';
import {
    login, vuAccount, get, getAll, send, sendAll, expectStatus, think, envNumber
} from './lib/dems.js';
import { integrityErrors } from './lib/integrity.js';

const VUS = envNumber('VUS', 30);
const DURATION = __ENV.DURATION || '3m';
// MAX_OPEN in plugins/event-submissions/rules.js
const MAX_OPEN_IDEAS = 3;
const PARALLEL_IDEAS = 5;

const optional = { responseCallback: http.expectedStatuses(200, 404) };

export const options = {
    noCookiesReset: true,
    scenarios: {
        members: {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: [{ duration: '30s', target: VUS }, { duration: DURATION, target: VUS }, { duration: '20s', target: 0 }],
            gracefulRampDown: '30s',
            exec: 'member'
        },
        admin: { executor: 'constant-vus', vus: 1, duration: `${durationSeconds(DURATION) + 50}s`, exec: 'admin' }
    },
    thresholds: {
        integrity_errors: ['count==0'],
        http_req_failed: ['rate<0.01'],
        'http_req_duration{kind:api}': ['p(95)<500'],
        checks: ['rate>0.99']
    }
};

/** Seconds of a k6 duration like `3m`, `90s` or `1h`. */
function durationSeconds(text) {
    const match = /^(\d+)(s|m|h)$/.exec(text);
    if (!match) return 180;
    return Number(match[1]) * { s: 1, m: 60, h: 3600 }[match[2]];
}

let pluginFiles = null;

/** Client files of the switched-on plugins, like core/plugins.js loads them. */
function loadPluginFiles() {
    const res = get('/api/plugins');
    expectStatus(res, 200, 'plugin list');
    const plugins = res.status === 200 ? res.json() : [];
    const files = [];
    for (const plugin of plugins) {
        if (plugin.client) files.push([`/plugins/${plugin.id}/client.js`, 'GET /plugins/:id/client.js']);
        if (plugin.css) files.push([`/plugins/${plugin.id}/client.css`, 'GET /plugins/:id/client.css']);
    }
    files.push(['/theme.css']);
    return files;
}

export function member() {
    if (pluginFiles === null) {
        login(vuAccount());
        pluginFiles = loadPluginFiles();
        getAll(pluginFiles).forEach((res, index) => expectStatus(res, 200, `plugin file ${pluginFiles[index][0]}`));
    }

    group('event ideas', () => {
        const mine = get('/api/plugins/event-submissions/mine', 'GET /api/plugins/event-submissions/mine', optional);
        if (mine.status === 404) return;
        expectStatus(mine, 200, 'own ideas');
        think(1, 3);

        // Five ideas at once: at most three may be open per member (serializeByMember)
        const openBefore = (mine.json() || []).filter((idea) => idea.status === 'open').length;
        const responses = sendAll(Array.from({ length: PARALLEL_IDEAS }, (_, index) => [
            'POST', '/api/plugins/event-submissions/', {
                title: `Lasttest-Idee ${index + 1}`,
                description: 'Automatisch vom Lasttest eingereicht und gleich wieder zurückgezogen.',
                wishedDate: '',
                category: ''
            }, 'POST /api/plugins/event-submissions/'
        ]), { responseCallback: http.expectedStatuses(200, 409) });
        const created = responses.filter((res) => res.status === 200).map((res) => res.json('id'));
        const allowed = Math.max(0, MAX_OPEN_IDEAS - openBefore);
        const fine = check(created, {
            [`at most ${MAX_OPEN_IDEAS} open ideas per member, also when sent at once`]: (ids) => ids.length <= allowed
        });
        if (!fine) {
            integrityErrors.add(1);
            console.error(`INTEGRITY event ideas: ${created.length} accepted at once, only ${allowed} allowed`);
        }
        think(2, 5);

        for (const id of created) {
            expectStatus(send('DELETE', `/api/plugins/event-submissions/${id}`, undefined, 'DELETE /api/plugins/event-submissions/:id'), 200, 'withdraw idea');
        }
    });
    think(1, 3);

    group('feedback', () => {
        const res = get('/api/plugins/event-feedback/mine', 'GET /api/plugins/event-feedback/mine', optional);
        expectStatus(res, [200, 404], 'own feedback');
    });
    think(2, 6);
}

export function admin() {
    if (pluginFiles === null) {
        login('admin');
        pluginFiles = [];
    }
    group('admin plugin views', () => {
        expectStatus(get('/api/admin/plugins'), 200, 'plugin management');
        for (const path of [
            '/api/plugins/event-submissions/counts',
            '/api/plugins/event-submissions/',
            '/api/plugins/event-feedback/summary',
            '/api/plugins/badges/badges',
            '/api/plugins/badges/meta',
            '/api/plugins/custom-design/'
        ]) {
            expectStatus(get(path, `GET ${path}`, optional), [200, 404], path);
        }
    });
    think(5, 10);
}
