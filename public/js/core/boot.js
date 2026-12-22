/**
 * Boot screen start (the dots live in boot-dots.js), CSRF token, server info
 * and the startup sequence (finishLoading).
 */
import { startCommunityApp } from './community-app.js';
import { state } from './state.js';
import { animateTo, prefersReducedMotion } from './motion.js';
import { chooseBootText, playBootDots, readCachedBootText, writeCachedBootText } from './boot-dots.js';
import { watchManagementAccess } from '../admin/management.js';
import { checkMaintenanceStatus } from '../admin/maintenance.js';
import { checkAuth } from './auth.js';
import { handleRoute, restorePendingRoute } from './router.js';
import { startInbox } from '../pages/inbox.js';
import { getErrorMessage, showError, showToast } from './ui.js';
import { avatar } from './components.js';
import { verifyBrowserSession, watchBrowserSession } from './session.js';
import { installRateLimitNotice } from './rate-limit-notice.js';
import { startServiceStatus } from './service-status.js';
import { checkSetupMode } from '../pages/setup.js';
import { loadPrivacyLinks, settlePrivacyConsent } from '../pages/privacy.js';
import { loadMiniPage, watchMiniPageSession } from '../pages/minipage.js';


let bootServerInfo;

/**
 * Boot screen (design 2026-12-01): asks the server for the boot text right away
 * and lets the dots of boot-dots.js form it; afterwards the loading screen fades
 * out and finishLoading() starts the app.
 */
export function runBootAnimation() {
    bootServerInfo = fetch('/api/server-info')
        .then(res => (res.ok ? res.json() : null))
        .catch(() => null);
    const textPromise = bootServerInfo.then(answer => {
        const text = chooseBootText(answer, readCachedBootText());
        writeCachedBootText(text);
        return text;
    });
    playBootDots({
        canvas: document.getElementById('boot-canvas'),
        subtitle: document.getElementById('boot-subtitle'),
        title: document.getElementById('boot-title'),
        textPromise,
        reducedMotion: prefersReducedMotion(),
        onDone: () => animateTo('#loading-screen', { opacity: 0, duration: 0.5, ease: 'power2.inOut', onComplete: finishLoading })
    });
}

export async function fetchCSRFToken() {
    try {
        const res = await fetch('/api/csrf-token');
        // The rate-limit notice has told the user already
        if (res.status === 429) return;
        const data = await res.json();
        state.csrfToken = data.token;
    } catch (e) {
        console.error('Failed to fetch CSRF token', e);
    }
}

// The AI block of /api/server-info in the shape of state.aiInfo
function aiInfoFrom(data) {
    const ai = (data && data.ai) || {};
    return {
        memberAssistant: !!ai.memberAssistant,
        assistantName: ai.assistantName || '',
        teaserText: ai.teaserText || '',
        adminAssistant: !!ai.adminAssistant
    };
}

/**
 * Ask the server again what of the AI is on (after a save in System › KI), so
 * bubble and editor assistant follow without a reload. A failure keeps the known state.
 *
 * @returns {Promise<void>}
 */
export async function refreshAiInfo() {
    try {
        const res = await fetch('/api/server-info');
        if (!res.ok) return;
        state.aiInfo = aiInfoFrom(await res.json());
    } catch {
        // Keep what is known; the next page load asks again
    }
}

export async function loadServerInfo() {
    try {
        const initial = bootServerInfo;
        bootServerInfo = undefined;
        let data = await initial;
        if (!data) {
            const res = await fetch('/api/server-info');
            if (res.status === 429) return;
            data = await res.json();
        }
        if (window.VERBOSE_LOG) console.log('[VERBOSE] GET /api/server-info', data);
        state.serverName = data.serverName || 'DEMS';
        state.serverIconUrl = data.iconUrl || null;
        state.aiInfo = aiInfoFrom(data);
        window._demsGuildId = data.guildId || '';
        // The styleguide link (#nav-debug) appears with the login, see showLoggedIn()
        window.DEBUG_MODE = data.debugMode === true;
        // Dev mock mode only: the dev panel (public/js/dev/panel.js) is loaded on demand
        if (data.devMock === true) import('../dev/panel.js').then(module => module.initDevPanel()).catch(err => console.error('Dev-Panel konnte nicht geladen werden', err));
        if (!window.DEBUG_MODE) {
            try { localStorage.removeItem('dems_verbose_log'); } catch { /* blocked storage */ }
            window.VERBOSE_LOG = false;
        }
        updateServerNameInUI();
    } catch (e) {
        console.error('Failed to fetch server info', e);
        state.serverName = 'DEMS';
    }
}

/**
 * Texts that name the Discord server. The guild name is used as it is:
 * many names already end in "Server" ("DEMS Dev Server").
 *
 * @param {string} guildName -> Name of the Discord server.
 * @returns {{ meta: string, events: string }} -> Meta description and events intro.
 */
export function serverNameTexts(guildName) {
    return {
        meta: `Dein Event-Management-System für ${guildName}`,
        events: `Entdecke die Events von ${guildName} und melde dich an!`
    };
}

export function updateServerNameInUI() {
    // The name comes from Discord -> always as text, never as markup
    for (const id of ['nav-brand-name', 'login-server-name', 'login-server-ref']) {
        const el = document.getElementById(id);
        if (el) el.textContent = state.serverName;
    }
    const icon = document.getElementById('login-server-icon');
    if (icon) icon.innerHTML = avatar({ url: state.serverIconUrl, name: state.serverName, size: 'xl' });

    // Update page title
    document.title = `DEMS — ${state.serverName} Event Management`;

    // Update meta description
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
        metaDesc.setAttribute('content', serverNameTexts(state.serverName).meta);
    }

    // Update events section description
    const eventsDesc = document.querySelector('#events-section .section-header p');
    if (eventsDesc) {
        eventsDesc.textContent = serverNameTexts(state.serverName).events;
    }
}

export async function finishLoading() {
    try {
        localStorage.setItem('dems_boot_ts', Date.now().toString());
    } catch {
        // Blocked storage: the boot screen simply plays again next time
    }
    const loadingScreen = document.getElementById('loading-screen');
    loadingScreen.style.display = 'none';
    document.getElementById('app').style.display = 'block';

    // A refused request of the general limiter says how long to wait
    installRateLimitNotice(verifyBrowserSession);
    await fetchCSRFToken();
    await loadServerInfo();
    // A fresh installation shows the setup wizard instead of login and router (#138)
    if (await checkSetupMode()) return;
    loadPrivacyLinks();

    const params = new URLSearchParams(window.location.search);
    if (params.get('error')) {
        showError(getErrorMessage(params.get('error')));
        window.history.replaceState({}, '', '/');
    }

    await checkAuth();
    // A policy the member has not accepted: only the consent dialog until they do (#138)
    await settlePrivacyConsent();
    startCommunityApp();
    if (state.currentUser) startInbox();
    await checkMaintenanceStatus();
    if (state.currentUser) {
        watchMiniPageSession();
        watchBrowserSession();
        watchManagementAccess();
    }
    else loadMiniPage();
    // Login notice and banner when Discord, bot, database or AI have a problem
    startServiceStatus();
    restorePendingRoute();
    handleRoute();
    window.addEventListener('hashchange', handleRoute);

}
