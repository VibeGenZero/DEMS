/**
 * Login state: /auth/me, logged-in/logged-out views, logout.
 */
import { clearManagement } from '../admin/management.js';
import { clearDeviceData } from './session.js';
import { state } from './state.js';
import { registerActions } from './actions.js';
import { showToast } from './ui.js';
import { avatar } from './components.js';
import { showFirstLoginModal } from '../pages/profile.js';
import { clearDirectory } from '../pages/directory.js';
import { clearGroups } from '../pages/groups.js';
import { forgetCommunitySession } from '../pages/community.js';
import { refreshPollBadge } from '../polls/polls.js';
import { showNewsAfterLogin } from './updates.js';
import { unloadPluginTabs } from './plugins.js';
import { syncNavigation } from './navigation.js';
import { syncCommands } from './commands.js';
import { clearMiniPageSession, endMiniPageSession } from '../pages/minipage.js';
import { confirmLeavingWebsite } from '../pages/site-editor.js';
import { clearInbox } from '../pages/inbox.js';

// POST with CSRF token: the server no longer logs out on a plain GET
export async function logout() {
    if (!await confirmLeavingWebsite()) return;
    try {
        const res = await fetch('/auth/logout', { method: 'POST', headers: { 'X-CSRF-TOKEN': state.csrfToken } });
        if (res.ok) {
            clearDeviceData();
            clearInbox();
            syncCommands(null);
            endMiniPageSession();
            window.location.href = '/';
            return;
        }
    } catch { /* falls through to the toast */ }
    showToast('Abmelden fehlgeschlagen. Bitte lade die Seite neu und versuche es erneut.', 'danger');
}

export async function checkAuth() {
    try {
        const res = await fetch('/auth/me');
        if (res.ok) {
            const data = await res.json();
            // Stricter check: must have at least an ID
            if (data && data.id) {
                state.currentUser = data;
                showLoggedIn();
                // With a privacy policy to accept, the popups wait for the consent (#138, pages/privacy.js)
                if (!data.privacyRequired) showLoginPopups(data.isNewUser);
            } else {
                state.currentUser = null;
                showLoggedOut();
            }
        } else {
            state.currentUser = null;
            showLoggedOut();
        }
    } catch {
        state.currentUser = null;
        showLoggedOut();
    }
}

/**
 * Popups after a login: the news once per version (D-13), never for a new
 * member, and the first-login dialog for a new member.
 *
 * @param {boolean} isNewUser -> First login of this member.
 */
export function showLoginPopups(isNewUser) {
    showNewsAfterLogin({ isNewUser });
    // Show first-login modal after a short delay so the UI renders first
    if (isNewUser) {
        setTimeout(showFirstLoginModal, 800);
    }
}

export function showLoggedIn() {
    clearGroups();
    forgetCommunitySession();
    clearDirectory();
    const userInfo = document.getElementById('user-info');
    userInfo.style.display = 'flex';

    document.getElementById('user-avatar').innerHTML = avatar({ url: state.currentUser.avatar, name: state.currentUser.displayName });
    document.getElementById('user-name').textContent = state.currentUser.displayName;
    syncNavigation(state.currentUser);
    syncCommands(state.currentUser);
    refreshPollBadge();
}

export function showLoggedOut() {
    clearManagement();
    clearDeviceData();
    clearGroups();
    forgetCommunitySession();
    clearInbox();
    clearDirectory();
    clearMiniPageSession();
    document.getElementById('user-info').style.display = 'none';
    unloadPluginTabs();
    syncNavigation(null);
    syncCommands(null);

    // Clear sensitive data from UI
    document.getElementById('user-avatar').innerHTML = '';
    document.getElementById('user-name').textContent = '';
}

registerActions({ logout: () => logout() });
