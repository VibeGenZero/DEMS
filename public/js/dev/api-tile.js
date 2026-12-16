/**
 * Tiles of the dev panel that work with code and requests: the code
 * executor (an iframe of /dev/console/, the only page allowed to eval), the
 * API tester and the log of the app's last fetch calls.
 */
import { registerActions } from '../core/actions.js';
import { escapeHtml } from '../core/ui.js';
import { devApi, refreshTile } from './panel.js';

const METHODS = ['GET', 'POST', 'PUT', 'DELETE'];
const LOG_SIZE = 50;

const requests = [];
// What the API tester shows, kept across redraws
const tester = { method: 'GET', path: '/api/events', body: '', status: '', answer: '' };
let recording = false;

/** Wrap window.fetch once and keep the last same-origin calls (newest first). */
export function recordFetch() {
    if (recording) return;
    recording = true;
    const original = window.fetch.bind(window);
    window.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href);
        const method = (init.method || (typeof input === 'string' ? '' : input.method) || 'GET').toUpperCase();
        const started = performance.now();
        const entry = { method, path: url.pathname + url.search, status: '…', ms: 0 };
        const sameOrigin = url.origin === location.origin;
        try {
            const res = await original(input, init);
            entry.status = res.status;
            return res;
        } catch (err) {
            entry.status = 'Fehler';
            throw err;
        } finally {
            entry.ms = Math.round(performance.now() - started);
            if (sameOrigin) logRequest(entry);
        }
    };
}

function logRequest(entry) {
    requests.unshift(entry);
    requests.length = Math.min(requests.length, LOG_SIZE);
    // Only redraw while the panel is open
    if (document.querySelector('#dev-panel.show')) refreshTile('requests');
}

function renderConsole() {
    return '<iframe class="dev-console-frame" src="/dev/console/" title="Code-Ausführer"></iframe>'
        + '<p class="dev-tile-note">Helfer: <code>dems</code> (state, api, navigate, showToast), <code>$</code>, <code>$$</code>; <code>await</code> geht direkt.</p>';
}

function renderApi() {
    const options = METHODS.map(method => `<option value="${method}"${method === tester.method ? ' selected' : ''}>${method}</option>`).join('');
    return `
      <div class="dev-tile-row dev-api-line">
        <select class="form-select form-select-sm dev-api-method" id="dev-api-method" aria-label="Methode">${options}</select>
        <input type="text" class="form-control form-control-sm" id="dev-api-path" value="${escapeHtml(tester.path)}" aria-label="Pfad" autocomplete="off">
      </div>
      <textarea class="form-control form-control-sm dev-api-body" id="dev-api-body" rows="3" placeholder="JSON-Body (optional)" aria-label="JSON-Body">${escapeHtml(tester.body)}</textarea>
      <div class="dev-tile-row dev-pick-actions">
        <button type="button" class="btn btn-sm btn-primary" data-click="devApiSend"><i class="bi bi-send" aria-hidden="true"></i> Senden</button>
        <span class="dev-api-status">${escapeHtml(tester.status)}</span>
      </div>
      ${tester.answer ? `<pre class="dev-tile-pre">${escapeHtml(tester.answer)}</pre>` : ''}`;
}

function renderRequests() {
    if (!requests.length) return '<p class="dev-tile-note">Noch keine Anfragen aufgezeichnet.</p>';
    const rows = requests.map((entry, index) => `
        <li><button type="button" class="dev-request" data-click="devApiFill" data-index="${index}">
          <span class="chip chip-sm ${entry.status >= 400 || entry.status === 'Fehler' ? 'chip-danger' : 'chip-success'}">${escapeHtml(String(entry.status))}</span>
          <span class="dev-request-line">${escapeHtml(entry.method)} ${escapeHtml(entry.path)}</span>
          <span class="dev-tile-note">${entry.ms} ms</span>
        </button></li>`).join('');
    return `<ol class="dev-request-list">${rows}</ol>`;
}

export const API_TILES = [
    // keep: the iframe is drawn once, so the console output survives closing the panel
    { id: 'console', title: 'Code-Ausführer', icon: 'terminal', wide: true, keep: true, render: renderConsole },
    { id: 'api', title: 'API-Tester', icon: 'send', render: renderApi },
    { id: 'requests', title: 'Letzte Requests', icon: 'activity', render: renderRequests }
];

function readTester() {
    tester.method = document.getElementById('dev-api-method').value;
    tester.path = document.getElementById('dev-api-path').value.trim();
    tester.body = document.getElementById('dev-api-body').value;
}

async function sendRequest() {
    readTester();
    let body;
    if (tester.body.trim()) {
        try {
            body = JSON.parse(tester.body);
        } catch {
            tester.status = 'Ungültiges JSON im Body.';
            tester.answer = '';
            return refreshTile('api');
        }
    }
    if (body !== undefined && tester.method === 'GET') {
        tester.status = 'GET-Anfragen haben keinen Body.';
        tester.answer = '';
        return refreshTile('api');
    }
    if (!tester.path.startsWith('/')) {
        tester.status = 'Der Pfad muss mit / beginnen.';
        tester.answer = '';
        return refreshTile('api');
    }
    try {
        const { status, ms, data } = await devApi(tester.method, tester.path, body);
        tester.status = `${status} · ${ms} ms`;
        tester.answer = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    } catch (err) {
        tester.status = `Fehler: ${err.message}`;
        tester.answer = '';
    }
    return refreshTile('api');
}

registerActions({
    devApiSend: () => sendRequest(),
    devApiFill: (el) => {
        const entry = requests[Number(el.dataset.index)];
        if (!entry) return;
        Object.assign(tester, { method: METHODS.includes(entry.method) ? entry.method : 'GET', path: entry.path, body: '', status: '', answer: '' });
        refreshTile('api');
    }
});
