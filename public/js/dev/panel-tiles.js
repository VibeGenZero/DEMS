/**
 * Basic tiles of the dev panel: persona, jump, tools and state.
 * Each tile is `{ id, title, icon, render() -> html, mount?(body), wide? }`.
 */
import { registerActions } from '../core/actions.js';
import { logout } from '../core/auth.js';
import { state } from '../core/state.js';
import { setThemeChoice } from '../core/theme.js';
import { escapeHtml, showToast } from '../core/ui.js';
import { devApi, hidePanel, refreshTile } from './panel.js';

const PERSONA_IDS = ['admin', 'raider', 'member', 'newbie'];
// Every section of the router; admin pages answer non-admins with their own notice
const SECTIONS = [
    ['#events', 'Events'], ['#polls', 'Umfragen'], ['#profile', 'Profil'], ['#admin', 'Admin'],
    ['#members', 'Mitglieder'], ['#insights', 'Auswertung'], ['#system', 'System'], ['#bot-control', 'Bot-Zentrale'],
    ['#info', 'Info'], ['#news', 'Neuigkeiten'], ['#privacy', 'Datenschutz'], ['#debug', 'Styleguide']
];
// Fields of `state` the state tile shows
const STATE_FIELDS = ['currentUser', 'serverName', 'aiInfo', 'detailEventId', 'currentPoll', 'selectedGuests'];
const TOAST_TYPES = ['success', 'danger', 'warning', 'info'];
const VERBOSE_KEY = 'dems_verbose_log';

let resetArmed = false;

function renderPersona() {
    const user = state.currentUser;
    const who = user
        ? `<p class="dev-tile-note">Angemeldet als <strong>${escapeHtml(user.displayName || user.username)}</strong>${user.isAdmin ? ' <span class="chip chip-sm chip-accent">Admin</span>' : ''}</p>`
        : '<p class="dev-tile-note">Nicht angemeldet</p>';
    const links = PERSONA_IDS.map(id => `<a class="btn btn-sm btn-secondary" href="/auth/dev-login/${id}">${id}</a>`).join('');
    return `${who}<div class="dev-tile-row">${links}</div>`;
}

async function renderJump() {
    const buttons = SECTIONS.map(([hash, label]) => `<button type="button" class="btn btn-sm btn-ghost" data-click="devJump" data-hash="${hash}">${label}</button>`);
    const { data } = await devApi('GET', '/api/events');
    const first = data && Array.isArray(data.data) ? data.data[0] : null;
    if (first) buttons.push(`<button type="button" class="btn btn-sm btn-ghost" data-click="devJump" data-hash="#event/${escapeHtml(first.id)}">Erstes Event</button>`);
    buttons.push('<button type="button" class="btn btn-sm btn-ghost" data-click="devLogout">Login-Seite</button>');
    return `<div class="dev-tile-row">${buttons.join('')}</div>`;
}

function renderTools() {
    const toasts = TOAST_TYPES.map(type => `<button type="button" class="btn btn-sm btn-secondary" data-click="devToast" data-type="${type}">${type}</button>`).join('');
    const verbose = window.VERBOSE_LOG === true;
    const reset = resetArmed
        ? '<button type="button" class="btn btn-sm btn-danger" data-click="devReset">Wirklich zurücksetzen?</button>'
        : '<button type="button" class="btn btn-sm btn-danger-soft" data-click="devReset">DB zurücksetzen</button>';
    return `
      <p class="dev-tile-label">Toasts</p><div class="dev-tile-row">${toasts}</div>
      <p class="dev-tile-label">Darstellung</p>
      <div class="dev-tile-row">
        <button type="button" class="btn btn-sm btn-secondary" data-click="devTheme" data-theme="light"><i class="bi bi-sun" aria-hidden="true"></i> Hell</button>
        <button type="button" class="btn btn-sm btn-secondary" data-click="devTheme" data-theme="dark"><i class="bi bi-moon" aria-hidden="true"></i> Dunkel</button>
        <button type="button" class="btn btn-sm btn-secondary" data-click="devVerbose">VERBOSE_LOG: ${verbose ? 'an' : 'aus'}</button>
      </div>
      <p class="dev-tile-label">Daten</p><div class="dev-tile-row">${reset}</div>`;
}

function renderState() {
    const picked = Object.fromEntries(STATE_FIELDS.map(field => [field, state[field]]));
    return `<pre class="dev-tile-pre">${escapeHtml(JSON.stringify(picked, null, 2))}</pre>
      <button type="button" class="btn btn-sm btn-secondary" data-click="devRefreshState"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Aktualisieren</button>`;
}

export const BASIC_TILES = [
    { id: 'persona', title: 'Persona', icon: 'person-badge', render: renderPersona },
    { id: 'jump', title: 'Springen', icon: 'signpost-2', render: renderJump },
    { id: 'tools', title: 'Werkzeuge', icon: 'wrench-adjustable', render: renderTools },
    { id: 'state', title: 'Zustand', icon: 'braces', render: renderState }
];

async function resetDatabase() {
    if (!resetArmed) {
        resetArmed = true;
        await refreshTile('tools');
        return;
    }
    resetArmed = false;
    const { status, data } = await devApi('POST', '/api/dev/reset');
    if (status !== 200) {
        showToast((data && data.error) || 'Zurücksetzen fehlgeschlagen.', 'danger');
        await refreshTile('tools');
        return;
    }
    showToast('Dev-Datenbank zurückgesetzt.', 'success');
    location.reload();
}

registerActions({
    devJump: async (el) => {
        await hidePanel();
        location.hash = el.dataset.hash;
    },
    devLogout: async () => {
        await hidePanel();
        await logout();
    },
    devToast: (el) => showToast(`Test-Toast (${el.dataset.type})`, el.dataset.type),
    devTheme: (el) => setThemeChoice(el.dataset.theme),
    devVerbose: () => {
        window.VERBOSE_LOG = !window.VERBOSE_LOG;
        if (window.VERBOSE_LOG) localStorage.setItem(VERBOSE_KEY, 'true');
        else localStorage.removeItem(VERBOSE_KEY);
        return refreshTile('tools');
    },
    devReset: () => resetDatabase(),
    devRefreshState: () => refreshTile('state')
});
