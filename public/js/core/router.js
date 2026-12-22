/**
 * Hash router: handleRoute, navigateTo and the pending route before a login.
 */
import { registerActions } from './actions.js';
import { state } from './state.js';
import { stopLiveRefresh } from './live-refresh.js';
import { showPluginPage } from './plugins.js';
import { placeNavMarker, syncNavbarHeight } from './tab-glider.js';
import { markNavigation } from './navigation.js';
import { closeMobileMenu } from './mobile-navigation.js';
import { showBotControlSection } from '../admin/bot-control.js';
import { showManagement } from '../admin/management.js';
import { showAdminSection } from '../admin/dashboard.js';
import { showEventEditor } from '../admin/editor-page.js';
import { showInsightsSection } from '../admin/insights.js';
import { showMemberDetail, showMembersSection } from '../admin/members.js';
import { showSystemSection } from '../admin/system.js';
import { beginCardClose, landCardFlight } from '../events/card-flight.js';
import { showEventDetail } from '../events/detail.js';
import { showEventsSection } from '../events/list.js';
import { showEventManagement } from '../events/management.js';
import { showEventLibrary } from '../events/library.js';
import { showEventReports } from '../events/reports.js';
import { confirmScannedEvent } from '../events/attendance.js';
import { showDebugSection } from '../pages/debug.js';
import { showWebsiteEditor } from '../pages/site-editor.js';
import { showHomeSection } from '../pages/home.js';
import { showInboxSection } from '../pages/inbox.js';
import { showInfoSection } from '../pages/info.js';
import { showNewsSection } from '../pages/news.js';
import { showPrivacySection } from '../pages/privacy.js';
import { clearMiniPage, loadMiniPage } from '../pages/minipage.js';
import { showProfileSection } from '../pages/profile.js';
import { showDirectory } from '../pages/directory.js';
import { showGroups } from '../pages/groups.js';
import { showCommunity } from '../pages/community.js';
import { showPollDetail, showPollsSection } from '../polls/polls.js';

// Discord messages sent before v2.5.1 link to #events/<id> instead of #event/<id>
export const LEGACY_EVENT_ROUTE = /^events\/(.+)$/;

// Event a logged-out user opened -> shown after the Discord login
export const PENDING_ROUTE_KEY = 'dems_pending_route';

export const PENDING_ROUTE_MAX_AGE_MS = 15 * 60 * 1000;

/**
 * Remember the event a logged-out user opened, because the OAuth callback
 * always redirects to #events.
 */
export function rememberPendingRoute(route) {
    try {
        localStorage.setItem(PENDING_ROUTE_KEY, JSON.stringify({ route, savedAt: Date.now() }));
    } catch {
        // A blocked storage cannot carry the route across the OAuth redirect.
    }
}

/**
 * The login redirect (#events) may resume a single pending detail page.
 * Only after that, use the member's preferred start page if set.
 */
export function restorePendingRoute() {
    if (!state.currentUser) return;
    let pending;
    try {
        const stored = localStorage.getItem(PENDING_ROUTE_KEY);
        if (stored) {
            localStorage.removeItem(PENDING_ROUTE_KEY);
            pending = JSON.parse(stored);
        }
    } catch {
        // A broken or blocked store must not prevent a personal start page.
    }
    const hash = window.location.hash.replace('#', '');
    if (hash && hash !== 'events') return;
    const age = Date.now() - pending?.savedAt;
    if (age >= 0 && age < PENDING_ROUTE_MAX_AGE_MS && (/^(event|poll)\/[^/]+$/.test(pending.route)
        || /^event\/[\w-]+\/checkin\/[a-f0-9-]{36}$/.test(pending.route))) {
        history.replaceState(null, '', '#' + pending.route);
    } else if (state.currentUser.startPage === 'home') {
        history.replaceState(null, '', '#home');
    }
}

// The page that is shown may veto leaving it (unsaved input); see setLeaveGuard
let leaveGuard = null;
let lastHash = null;
let guardPending = false;
// The page that is shown is told once when another route replaces it; see onRouteLeave
let leaveHandler = null;

const routeOf = (hash) => String(hash || '').split('/')[0];

/**
 * Let the shown page decide whether it may be left.
 *
 * The guard is asked once before another route or parameter is shown. An
 * answer at once (true or false) leaves the browser history alone. A promise
 * (a confirm dialog) puts the address of the shown page back while it waits.
 * A guard that answered true is used up: the page sets it again when it is
 * shown again.
 *
 * @param {Function|null} guard -> `({ route, param }) => boolean | Promise<boolean>`; false keeps the page. null removes the guard.
 * @returns {void}
 */
export function setLeaveGuard(guard) {
    leaveGuard = typeof guard === 'function' ? guard : null;
}

/**
 * Tell the shown page when another route is shown instead of it.
 *
 * Unlike the guard this cannot be vetoed and does not depend on it: the
 * callback runs once, before the other route is drawn. A change of the
 * parameter within the same route (`#system/a` -> `#system/b`) does not count.
 *
 * @param {Function|null} callback -> Called without arguments; null removes it.
 * @returns {void}
 */
export function onRouteLeave(callback) {
    leaveHandler = typeof callback === 'function' ? { route: routeOf(lastHash), callback } : null;
}

// A confirmed loss of access also ends the route, even when navigation needs no hash change.
export function leaveCurrentRoute() {
    const handler = leaveHandler;
    leaveHandler = null;
    handler?.callback();
}

// The guard did not say yes at once: keep the shown page in the address; a promise may still allow the change
async function settleLeaveGuard(hash, answer) {
    history.replaceState(null, '', '#' + lastHash);
    if (!answer || typeof answer.then !== 'function') return;
    guardPending = true;
    let allowed = false;
    try {
        allowed = (await answer) === true;
    } finally {
        guardPending = false;
    }
    if (!allowed) return;
    leaveGuard = null;
    // Replaces the entry that was put back, so nothing is added to the history; the hash change routes
    window.location.replace('#' + hash);
}

/**
 * Show the section of the current hash.
 *
 * @returns {Promise<void>|void} -> For the overview and an event page: resolves once the section is drawn; with a leave guard: once it has answered.
 */
export function handleRoute() {
    closeMobileMenu();
    let hash = window.location.hash.replace('#', '') || 'events';
    if (leaveGuard && lastHash !== null && hash !== lastHash) {
        // A second navigation while the question is open changes nothing
        if (guardPending) {
            history.replaceState(null, '', '#' + lastHash);
            return;
        }
        const [nextRoute, nextParam] = hash.split('/');
        const answer = leaveGuard({ route: nextRoute, param: nextParam });
        if (answer !== true) return settleLeaveGuard(hash, answer);
        leaveGuard = null;
    }

    stopLiveRefresh();
    // Clear countdown timers
    state.countdownTimers.forEach(t => clearInterval(t));
    state.countdownTimers = [];

    // Clear bot status refresh when navigating away
    if (state.botStatusRefreshInterval) {
        clearInterval(state.botStatusRefreshInterval);
        state.botStatusRefreshInterval = null;
    }

    const legacyEvent = hash.match(LEGACY_EVENT_ROUTE);
    if (legacyEvent) {
        hash = 'event/' + legacyEvent[1];
        history.replaceState(null, '', '#' + hash);
    }
    lastHash = hash;
    const parts = hash.split('/');
    const route = parts[0];
    const param = parts[1];
    if (state.currentUser && route !== 'events') clearMiniPage();

    if (leaveHandler && leaveHandler.route !== route) leaveCurrentRoute();

    // A page opened by a card flight is copied before its section disappears
    const closingFlight = beginCardClose(route);

    document.querySelectorAll('.app-section').forEach(s => s.style.display = 'none');
    // The phone action bar of the event page also lifts the toasts; an event route sets it again
    document.getElementById('event-detail-section')?.classList.remove('has-action-bar');

    markNavigation(route, param);
    placeNavMarker();
    // The links of the navbar depend on who is logged in
    syncNavbarHeight();

    // Info, the release notes and the privacy policy are public
    if (!state.currentUser && route !== 'login' && route !== 'info' && route !== 'news' && route !== 'privacy') {
        if ((route === 'event' || route === 'poll') && param) rememberPendingRoute(hash);
        document.getElementById('login-section').style.display = 'block';
        return;
    }

    switch (route) {
        case 'event-reports':
            return showEventReports(param);
        case 'event-library':
            return showEventLibrary();
        case 'event-management':
            return showEventManagement(param, parts[2]);
        case 'website':
            if (param === 'editor' && (state.currentUser.isAdmin ||
                ['site.edit', 'site.design'].some(key => state.currentUser.permissions?.includes(key)))) {
                return showWebsiteEditor();
            }
            navigateTo('events');
            break;
        case 'home':
            return showHomeSection();
        case 'inbox':
            return showInboxSection();
        case 'events': {
            loadMiniPage();
            const shown = showEventsSection();
            if (closingFlight) landCardFlight(shown);
            return shown;
        }
        case 'event': {
            const scan = parts.length === 4 && parts[2] === 'checkin' && /^[a-f0-9-]{36}$/.test(parts[3]);
            if (scan) {
                lastHash = 'event/' + param;
                history.replaceState(null, '', '#' + lastHash);
            }
            const detail = showEventDetail(param);
            if (scan) detail.then(() => confirmScannedEvent(param, parts[3]));
            document.querySelector('#event-detail-section [data-click="closeEventPage"]')?.focus({ preventScroll: true });
            return detail;
        }
        case 'polls':
            showPollsSection();
            break;
        case 'poll':
            showPollDetail(param);
            break;
        case 'community':
            return showCommunity(param);
        case 'groups':
            return showGroups(param);
        case 'directory':
            return showDirectory(param);
        case 'profile':
            showProfileSection();
            break;
        case 'management':
            return showManagement(param);
        case 'admin':
            if (state.currentUser && state.currentUser.isAdmin) {
                showAdminSection();
            } else {
                navigateTo('events');
            }
            break;
        case 'members':
            if (state.currentUser && state.currentUser.isAdmin) {
                showMembersSection();
            } else {
                navigateTo('events');
            }
            break;
        case 'insights':
            if (state.currentUser?.isAdmin || state.currentUser?.permissions?.includes('insights.read')) {
                showInsightsSection();
            } else {
                navigateTo('events');
            }
            break;
        case 'system':
            if (state.currentUser && state.currentUser.isAdmin) {
                return showSystemSection(param);
            } else {
                navigateTo('events');
            }
            break;
        case 'event-editor':
            if (state.currentUser && state.currentUser.isAdmin) {
                return showEventEditor(param);
            } else {
                navigateTo('events');
            }
            break;
        case 'member':
            if (state.currentUser && state.currentUser.isAdmin) {
                showMemberDetail(param);
            } else {
                navigateTo('events');
            }
            break;
        case 'bot-control':
            if (state.currentUser && state.currentUser.isAdmin) {
                showBotControlSection();
            } else {
                navigateTo('events');
            }
            break;
        case 'info':
            showInfoSection();
            break;
        case 'news':
            showNewsSection();
            break;
        case 'privacy':
            showPrivacySection();
            break;
        case 'p':
            // Access ('member' / 'admin') is checked by the page the plugin registered
            return showPluginPage(param, parts.slice(2).join('/'));
        case 'debug':
            if (window.DEBUG_MODE) {
                showDebugSection();
            } else {
                navigateTo('events');
            }
            break;
        default:
            if (state.currentUser) loadMiniPage();
            showEventsSection();
    }
}

export function navigateTo(route) {
    window.location.hash = '#' + route;
}

registerActions({ navigateTo: (el) => navigateTo(el.dataset.route) });
