/** A missing login or a different login in another tab invalidates the whole loaded SPA. */
import { state } from './state.js';
import { stopLiveRefresh } from './live-refresh.js';
import { setLeaveGuard } from './router.js';
import { clearMiniPageSession } from '../pages/minipage.js';
import { resetDeviceList } from '../pages/sessions.js';
import { clearInbox } from '../pages/inbox.js';

let watching = false;
let checking;
let ended = false;
const cleanups = new Set();

export function onSessionEnd(cleanup) {
    cleanups.add(cleanup);
}

export function clearDeviceData() {
    stopLiveRefresh();
    resetDeviceList();
    for (const cleanup of cleanups) {
        try { cleanup(); } catch { /* Continue even if a browser store is blocked. */ }
    }
}

function leaveSession() {
    if (ended) return;
    ended = true;
    clearDeviceData();
    clearMiniPageSession();
    clearInbox();
    setLeaveGuard(null);
    state.currentUser = null;
    state.csrfToken = '';
    // A real navigation terminates all streams and disposes plugin state.
    document.querySelectorAll('.app-section, .modal, #user-info').forEach(el => { el.style.display = 'none'; });
    window.location.replace('/');
}

export async function verifyBrowserSession() {
    const current = state.currentUser;
    if (!current?.sessionRef || ended) return;
    if (checking) return checking;
    checking = (async () => {
        try {
            const response = await fetch('/auth/session', { cache: 'no-store' });
            if (!response.ok) return;
            const data = await response.json();
            if (state.currentUser === current && (data.active === false ||
                (data.active && data.reference !== current.sessionRef))) leaveSession();
        } catch { /* Network loss alone is not evidence that the session ended. */ }
    })().finally(() => { checking = null; });
    return checking;
}

export function watchBrowserSession() {
    if (watching) return;
    watching = true;
    const visible = () => { if (!document.hidden) verifyBrowserSession(); };
    window.addEventListener('storage', event => { if (event.key === 'dems_session_ended') verifyBrowserSession(); });
    window.addEventListener('pageshow', event => { if (event.persisted) visible(); });
    window.addEventListener('online', visible);
    document.addEventListener('visibilitychange', visible);
    window.setInterval(visible, 60000);
}
