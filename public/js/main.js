/**
 * Entry point: loads every module (registrations and the temporary window
 * bridge run on import) and starts the app.
 */
import './admin/bot-control.js';
import './admin/bot-messages.js';
import './admin/dashboard.js';
import './admin/discord-import.js';
import './admin/editor-draft.js';
import './admin/editor-page.js';
import './admin/event-actions.js';
import './admin/event-rows.js';
import './admin/event-table.js';
import './admin/insights-view.js';
import './admin/insights.js';
import './admin/maintenance.js';
import './admin/member-rows.js';
import './admin/member-view.js';
import './admin/members.js';
import './admin/participant-message.js';
import './admin/registration-bulk.js';
import './admin/registrations.js';
import './admin/system-nav.js';
import './admin/system.js';
import './admin/system-ai.js';
import './admin/system-plugins.js';
import './admin/system-boot.js';
import './admin/wizard-builders.js';
import './admin/wizard-location.js';
import './admin/wizard-banner.js';
import './admin/wizard-templates.js';
import './admin/wizard-bot.js';
import './admin/wizard.js';
import './core/auth.js';
import './core/plugins.js';
import './core/router.js';
import './core/ui.js';
import './events/checkin.js';
import './events/comments.js';
import './events/detail.js';
import './events/guests.js';
import './events/list.js';
import './events/registration-form.js';
import './events/slots.js';
import './pages/debug.js';
import './pages/debug-components.js';
import './pages/discord-guide.js';
import './pages/home.js';
import './pages/inbox.js';
import './pages/setup.js';
import './pages/privacy.js';
import './pages/profile-view.js';
import './pages/news-view.js';
import './pages/news.js';
import './pages/profile.js';
import './polls/admin.js';
import './polls/polls.js';
import { initActions } from './core/actions.js';
import { initCommands } from './core/commands.js';
import { finishLoading, runBootAnimation } from './core/boot.js';
import { initDialogMotion } from './core/motion.js';
import { initMobileNavigation } from './core/mobile-navigation.js';
import { initTabGlider } from './core/tab-glider.js';
import { initTheme, onThemeChange } from './core/theme.js';
import { refreshStyleguideTokens } from './pages/debug.js';
import { initCardFlight } from './events/card-flight.js';
import { loadUpdates } from './core/updates.js';
import { showUserData } from './pages/info.js';
import { watchPrivacyAnswers } from './pages/privacy.js';

initActions(document);
// Dialogs and toasts only open once the page is there
document.addEventListener('DOMContentLoaded', () => {
    // theme-boot.js already set the scheme; this adds the date picker theme and the live system switch
    onThemeChange(refreshStyleguideTokens);
    initTheme();
    initDialogMotion(document);
    initCommands();
    initMobileNavigation();
    initCardFlight(document);
    initTabGlider(document);
    // A new privacy policy during the visit reopens the consent dialog (#138)
    watchPrivacyAnswers();
});

document.addEventListener('DOMContentLoaded', () => {
    // A blocked storage (private mode) counts as "never booted"
    let lastBoot = null;
    try {
        lastBoot = localStorage.getItem('dems_boot_ts');
    } catch {
        lastBoot = null;
    }
    const shouldSkip = lastBoot && (Date.now() - parseInt(lastBoot, 10)) < 86_400_000;

    if (shouldSkip) {
        document.getElementById('loading-screen').style.display = 'none';
        finishLoading();
    } else {
        runBootAnimation();
    }
});

document.addEventListener('click', (e) => {
    const suggestionsEl = document.getElementById('location-suggestions');
    if (suggestionsEl && !e.target.closest('#event-location-text') && !e.target.closest('#location-suggestions')) {
        suggestionsEl.style.display = 'none';
    }
});

// Login state and routing belong to finishLoading() -> checkAuth(); a second
// /auth/me request here raced with it and swallowed the isNewUser flag
document.addEventListener('DOMContentLoaded', () => {
    // Version badge and unread dot only; the popup waits for the login (core/auth.js)
    loadUpdates();
});

// Attach event listener for data button
document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('info-show-data-btn');
    if (btn) {
        btn.addEventListener('click', showUserData);
    }
});
