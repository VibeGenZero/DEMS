/**
 * Service status for members (utils/serviceStatus.js, GET /api/status): a notice on
 * the login page when the Discord login has a problem, and a banner for logged-in
 * members naming every affected service. Admins get a link to System › Übersicht.
 */
import { state } from './state.js';
import { registerActions } from './actions.js';
import { escapeHtml, toggleElement } from './ui.js';

const POLL_MS = 2 * 60 * 1000;
const PROBLEM_STATES = new Set(['degraded', 'down']);
// The Discord API covers the login: when it is the cause, its message says so
const LOGIN_SERVICES = ['discordLogin', 'discordApi'];
const DISMISS_KEY = 'dems-service-banner-dismissed';

let timer = null;
let shownKey = '';

/**
 * Services of the status answer that have a problem right now.
 *
 * @param {Object|null} status -> answer of GET /api/status.
 * @returns {Array<Object>} -> `{ id, label, state, message }` of each affected service.
 */
export function problemsOf(status) {
    return (status?.services || []).filter(service => PROBLEM_STATES.has(service.state) && service.message);
}

/**
 * Key of a set of problems: hiding the banner holds until a different problem appears.
 *
 * @param {Array<Object>} problems -> result of problemsOf.
 * @returns {string} -> e.g. "bot:down|discordApi:degraded"; '' without a problem.
 */
export function problemKey(problems) {
    return problems.map(problem => `${problem.id}:${problem.state}`).sort().join('|');
}

/**
 * Message of the login page: the login itself first, otherwise the Discord API.
 *
 * @param {Array<Object>} problems -> result of problemsOf.
 * @returns {string} -> the message, '' when the login has no problem.
 */
export function loginNotice(problems) {
    const affected = problems.filter(problem => LOGIN_SERVICES.includes(problem.id));
    // The Discord API names the cause; the login message alone when only the login is affected
    const api = affected.find(problem => problem.id === 'discordApi');
    return (api || affected[0])?.message || '';
}

/**
 * Messages of the banner, one per problem; the login message is left out when the
 * Discord API (its cause) is down, too.
 *
 * @param {Array<Object>} problems -> result of problemsOf.
 * @returns {Array<string>} -> messages in the order of the API.
 */
export function bannerMessages(problems) {
    const apiDown = problems.some(problem => problem.id === 'discordApi');
    return problems
        .filter(problem => !(apiDown && problem.id === 'discordLogin'))
        .map(problem => problem.message);
}

function readDismissed() {
    try { return sessionStorage.getItem(DISMISS_KEY) || ''; } catch { return ''; }
}

function renderLoginNotice(problems) {
    const notice = document.getElementById('login-service-notice');
    if (!notice) return;
    const text = loginNotice(problems);
    document.getElementById('login-service-notice-text').textContent = text;
    toggleElement(notice, Boolean(text));
}

function renderBanner(problems) {
    const banner = document.getElementById('service-status-banner');
    if (!banner) return;
    const key = problemKey(problems);
    const visible = Boolean(state.currentUser) && key !== '' && key !== readDismissed();
    shownKey = key;
    toggleElement(banner, visible);
    if (!visible) return;
    const messages = bannerMessages(problems).map(message => `<span>${escapeHtml(message)}</span>`).join(' ');
    const adminLink = state.currentUser?.isAdmin
        ? ' <a href="#system" class="service-status-link">Details unter System › Übersicht</a>'
        : '';
    document.getElementById('service-status-banner-text').innerHTML = messages + adminLink;
}

/**
 * Ask the server for the service status and update login notice and banner.
 * A failed request changes nothing (the page keeps the last answer).
 *
 * @returns {Promise<void>}
 */
export async function refreshServiceStatus() {
    try {
        const res = await fetch('/api/status');
        if (!res.ok) return;
        const problems = problemsOf(await res.json());
        renderLoginNotice(problems);
        renderBanner(problems);
    } catch {
        // Offline or the server restarts: the next round tries again
    }
}

/**
 * Show the status now and every two minutes.
 *
 * @returns {Promise<void>}
 */
export async function startServiceStatus() {
    await refreshServiceStatus();
    if (!timer) timer = setInterval(refreshServiceStatus, POLL_MS);
}

// "Ausblenden": hidden for this browser session until a different problem appears
function dismissServiceBanner() {
    try { sessionStorage.setItem(DISMISS_KEY, shownKey); } catch { /* private mode: hide only now */ }
    toggleElement(document.getElementById('service-status-banner'), false);
}

registerActions({ dismissServiceBanner });
