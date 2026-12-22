/** The palette stores only route IDs. Current permissions and event results supply every label and link. */
import { registerActions } from './actions.js';
import { navigationItems, navigationVisible } from './navigation.js';
import { pluginTabVisible } from './plugins.js';
import { navigateTo } from './router.js';
import { state } from './state.js';
import { escapeHtml, showToast, toggleElement } from './ui.js';

const extras = [
    ['inbox', 'Posteingang', 'bi-bell'],
    ['community', 'Community-Beiträge', 'bi-newspaper'],
    ['directory', 'Mitgliederverzeichnis', 'bi-people'],
    ['groups', 'Gruppen', 'bi-people-fill'],
    ['news', 'Versionshinweise', 'bi-megaphone'],
    ['privacy', 'Datenschutz', 'bi-shield-check']
];
const input = () => document.getElementById('command-query');
const list = () => document.getElementById('command-results');
const status = () => document.getElementById('command-status');
const trigger = () => document.getElementById('nav-search');
const storageKey = () => 'dems_pins_' + state.currentUser.id;
const allowed = () => state.currentUser?.id && !state.currentUser.privacyRequired;
const normalize = text => text.trim().toLocaleLowerCase('de');
let session;

function pins() {
    try {
        const ids = JSON.parse(localStorage.getItem(storageKey()));
        if (Array.isArray(ids)) return new Set(ids.filter(id => typeof id === 'string'));
    } catch { /* Private browsing still supports search. */ }
    return new Set();
}

function accessible(id) {
    if (id.startsWith('p/')) return pluginTabVisible(id.slice(2));
    if (id === 'admin' && !state.currentUser.isAdmin) return false;
    if (id === 'management') return navigationVisible('admin', state.currentUser);
    return navigationVisible(id === 'website/editor' ? 'website' : id, state.currentUser);
}

export function commandTargets(links = navigationItems(), events = [], query = '') {
    if (!allowed()) return [];
    const pinned = pins();
    const rows = new Map();
    const add = (id, label, icon, event = false) => {
        if (!label || (!event && !normalize(label).includes(normalize(query)))) return;
        rows.set(id, { id, label, icon: icon || 'bi-grid', pinned: pinned.has(id), event });
    };
    for (const { hash, label, icon, visible } of links) {
        if (!visible || !hash?.startsWith('#')) continue;
        const id = hash.slice(1);
        if (accessible(id)) add(id, label, icon);
    }
    for (const [id, label, icon] of extras) add(id, label, icon);
    for (const event of events) {
        if (!/^[\w-]{1,128}$/.test(event.id) || (event.status && event.status !== 'active')) continue;
        add('event/' + event.id, event.title, 'bi-calendar-event', true);
    }
    return [...rows.values()].sort((a, b) => Number(b.pinned) - Number(a.pinned));
}

export function isCommandShortcut(event) {
    const target = event.target;
    return Boolean(!event.defaultPrevented && !event.repeat && !event.altKey && !event.isComposing
        && (event.ctrlKey || event.metaKey) && event.key?.toLowerCase() === 'k'
        && !target?.isContentEditable && !['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)
        && !target?.closest?.('[role="textbox"], [contenteditable="true"]'));
}

function resultRow(row) {
    const id = escapeHtml(row.id);
    const label = escapeHtml(row.label);
    return `<li class="d-flex align-items-center gap-1">
        <button type="button" class="command-link btn btn-ghost flex-grow-1" data-click="chooseCommand" data-command="${id}">
            <i class="bi ${escapeHtml(row.icon)}" aria-hidden="true"></i>
            <span>${label}${row.event ? '<small class="d-block text-secondary">Event</small>' : ''}</span>
        </button>
        <button type="button" class="btn btn-ghost btn-icon" data-click="pinCommand" data-command="${id}"
            aria-label="${label} ${row.pinned ? 'lösen' : 'anheften'}" aria-pressed="${row.pinned}">
            <i class="bi bi-pin-angle${row.pinned ? '-fill' : ''}" aria-hidden="true"></i>
        </button></li>`;
}

function select(index, scroll = false) {
    const { rows, loading, failed } = session;
    const active = rows[index];
    session.active = active?.id;
    const items = [...list().querySelectorAll('li')];
    items.forEach((item, i) => item.classList.toggle('command-active', i === index));
    if (scroll) items[index]?.scrollIntoView({ block: 'nearest' });
    const suffix = failed ? ' Events konnten nicht geladen werden.' : '';
    status().textContent = (active ? `${index + 1} von ${rows.length} · ${active.label}` : loading ? 'Suche läuft …' : 'Keine Treffer.') + suffix;
}

function currentResults() {
    if (!session || session.viewer !== viewer()) return [];
    return commandTargets(navigationItems(), session.events, input().value);
}

function render() {
    if (!session) return;
    const focus = list().contains(document.activeElement) ? document.activeElement.dataset : null;
    session.rows = currentResults();
    list().innerHTML = session.rows.map(resultRow).join('');
    select(Math.max(0, session.rows.findIndex(row => row.id === session.active)));
    // A reply, plugin or permission change can replace the focused button.
    // Keep the focus inside the modal so Bootstrap can still handle Escape.
    if (focus?.command) {
        const replacement = [...list().querySelectorAll('[data-command]')].find(item =>
            item.dataset.command === focus.command && item.dataset.click === focus.click);
        (replacement || input()).focus({ preventScroll: true });
    }
}

function pinCommand(button) {
    const id = button.dataset.command;
    if (!currentResults().some(row => row.id === id)) return render();
    const saved = pins();
    if (saved.has(id)) saved.delete(id);
    else saved.add(id);
    try {
        localStorage.setItem(storageKey(), JSON.stringify([...saved]));
    } catch {
        showToast('Favorit konnte nicht gespeichert werden.', 'warning');
        return;
    }
    session.active = id;
    render();
    [...list().querySelectorAll('[data-click="pinCommand"]')].find(item => item.dataset.command === id)?.focus();
}

// Never cache results across changes to the member or their permissions.
function viewer() {
    const user = state.currentUser;
    return JSON.stringify([user?.id, user?.isAdmin, user?.permissions, user?.roles, user?.privacyRequired]);
}

async function loadEvents(request, query) {
    try {
        const events = [];
        const wanted = [...pins()].filter(id => id.startsWith('event/'));
        let page = 1;
        do {
            const response = await fetch('/api/events?upcoming=1&limit=100&page=' + page + '&search=' + encodeURIComponent(query),
                { signal: request.signal, cache: 'no-store' });
            if (!response.ok) throw new Error();
            const { data, meta } = await response.json();
            if (request.signal.aborted || session?.viewer !== viewer()) return;
            for (const event of data) {
                for (const row of event.seriesDates?.length ? event.seriesDates : [event]) {
                    if (events.length < 20 || wanted.includes('event/' + row.id)) {
                        events.push({ id: row.id, title: row.title || event.title, status: row.status || event.status });
                    }
                }
            }
            if (!(page < meta?.totalPages) || wanted.every(id => events.some(event => 'event/' + event.id === id))) break;
            page++;
        } while (!request.signal.aborted);
        session.events = events;
    } catch {
        if (request.signal.aborted || session?.viewer !== viewer()) return;
        session.failed = true;
    }
    session.loading = false;
    render();
}

function cancelSearch() {
    clearTimeout(session.timer);
    session.request?.abort();
}

function searchCommands() {
    if (!session) return;
    cancelSearch();
    const query = input().value.trim();
    const request = new AbortController();
    Object.assign(session, { request, events: [], loading: true, failed: false, active: null });
    render();
    session.timer = setTimeout(() => loadEvents(request, query), query ? 180 : 0);
}

function choose(id) {
    if (!session) return;
    if (id && !currentResults().some(row => row.id === id)) return render();
    if (!id && session.loading) return;
    session.destination = id;
    session.modal.hide();
}

function openCommands(button) {
    if (!allowed() || session || document.querySelector('.modal.show')) return;
    const dialog = document.getElementById('commandModal');
    const modal = bootstrap.Modal.getOrCreateInstance(dialog);
    session = { modal, viewer: viewer(), observer: new MutationObserver(render) };
    session.observer.observe(document.getElementById('navigation-list'), { childList: true, subtree: true });
    button.focus({ preventScroll: true });
    input().value = '';
    dialog.addEventListener('shown.bs.modal', () => {
        if (session.closed) return modal.hide();
        input().focus();
    }, { once: true });
    dialog.addEventListener('hidden.bs.modal', () => {
        const { destination, closed } = session;
        const visit = !closed && destination && currentResults().some(row => row.id === destination);
        cancelSearch();
        session.observer.disconnect();
        session = null;
        list().innerHTML = '';
        input().value = '';
        status().textContent = '';
        if (visit) navigateTo(destination);
    }, { once: true });
    searchCommands();
    modal.show();
}

export function syncCommands(user) {
    toggleElement(trigger(), Boolean(user));
    if (!session) return;
    session.closed = true;
    cancelSearch();
    session.observer.disconnect();
    session.events = [];
    session.rows = [];
    list().innerHTML = '';
    input().value = '';
    status().textContent = '';
    session.modal.hide();
}

export function initCommands() {
    document.addEventListener('keydown', event => {
        if (isCommandShortcut(event) && allowed() && trigger().style.display !== 'none' && !document.querySelector('.modal.show')) {
            event.preventDefault();
            const focused = document.activeElement;
            openCommands(focused && focused !== document.body ? focused : trigger());
        } else if (session && event.target === input() && !event.isComposing) {
            if (event.key === 'Enter') {
                event.preventDefault();
                choose(session.active);
            } else if (['ArrowDown', 'ArrowUp'].includes(event.key) && session.rows.length) {
                event.preventDefault();
                const index = session.rows.findIndex(row => row.id === session.active);
                const n = session.rows.length;
                select((index + (event.key === 'ArrowDown' ? 1 : -1) + n) % n, true);
            }
        }
    });
}

registerActions({ openCommands, searchCommands, chooseCommand: button => choose(button.dataset.command), pinCommand });
