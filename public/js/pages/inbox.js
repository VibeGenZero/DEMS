/** Private inbox. The server resolves a stored destination again when opened. */
import { registerActions } from '../core/actions.js';
import { emptyState, loadError, statusChip } from '../core/components.js';
import { navigateTo, onRouteLeave } from '../core/router.js';
import { state } from '../core/state.js';
import { escapeHtml, showConfirmDialog, showElement, showToast, toggleElement } from '../core/ui.js';

const ENDPOINT = '/api/user/notifications';
export const CATEGORIES = {
    registration: 'Anmeldung', waitlist: 'Warteliste', change: 'Änderung', reminder: 'Erinnerung',
    comment: 'Kommentar', game: 'Spieleinladung', badge: 'Badge', news: 'Neuigkeit', community: 'Kontakte und Gruppen', plugin: 'Erweiterungen'
};
const el = suffix => document.getElementById('inbox-' + suffix);
let unread = 0;
let items = [];
let cursor;
let category = '';
let generation = 0;
let latestCount = 0;
let timer;
let busy = false;

function displayCount(value) {
    latestCount++;
    unread = Math.max(0, Number(value) || 0);
    el('count').textContent = unread ? String(unread > 99 ? '99+' : unread) : '';
    toggleElement(el('count'), unread > 0);
    document.getElementById('nav-inbox').setAttribute('aria-label', unread ? `Posteingang, ${unread} ungelesen` : 'Posteingang');
}

export async function refreshInboxCount() {
    if (!state.currentUser || state.currentUser.privacyRequired) return;
    const request = ++latestCount;
    try {
        const result = await fetch(ENDPOINT + '?limit=1');
        if (!result.ok) return;
        const data = await result.json();
        if (request === latestCount) displayCount(data.unread);
    } catch { /* The full inbox offers a retry. Keep the last known count. */ }
}

export function startInbox() {
    clearInterval(timer);
    showElement(document.getElementById('nav-inbox'));
    refreshInboxCount();
    timer = setInterval(() => {
        if (!document.hidden) refreshInboxCount();
    }, 60000);
}

export function clearInbox() {
    clearInterval(timer);
    generation++;
    category = '';
    items = [];
    cursor = null;
    displayCount(0);
    toggleElement(document.getElementById('nav-inbox'), false);
    el('list').innerHTML = '';
}

function itemHtml(item) {
    const id = escapeHtml(item.id);
    const date = new Date(item.createdAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
    const message = escapeHtml(item.message);
    const text = item.target
        ? `<button type="button" class="inbox-target" data-click="openInboxTarget" data-notice="${id}">${message}<i class="bi bi-chevron-right ms-1" aria-hidden="true"></i></button>`
        : `<p class="mb-0">${message}</p>`;
    return `<li class="inbox-row${item.readAt ? '' : ' is-unread'}">
        <div class="inbox-copy">
            <div class="inbox-meta">
                ${statusChip(CATEGORIES[item.type] || 'Nachricht', { tone: 'accent' })}
                <time datetime="${escapeHtml(item.createdAt)}">${escapeHtml(date)}</time>
                ${item.readAt ? '' : '<strong>Ungelesen</strong>'}
            </div>
            ${text}
        </div>
        <div class="inbox-actions">
            ${item.readAt ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-click="readInboxItem" data-notice="${id}">Als gelesen markieren</button>`}
            <button type="button" class="btn btn-ghost btn-icon" data-click="deleteInboxItem" data-notice="${id}" aria-label="Nachricht löschen">
                <i class="bi bi-trash" aria-hidden="true"></i>
            </button>
        </div>
    </li>`;
}

function render() {
    el('read').disabled = !items.some(item => !item.readAt);
    toggleElement(el('more'), !!cursor);
    el('list').innerHTML = items.length ? `<ul class="inbox-items">${items.map(itemHtml).join('')}</ul>`
        : emptyState({ icon: 'envelope-open', title: category ? 'Keine Nachrichten in dieser Kategorie' : 'Dein Posteingang ist leer' });
}

async function load(more = false) {
    const current = ++generation;
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (more && cursor) params.set('before', cursor);
    if (!more) {
        items = [];
        el('list').innerHTML = '<p role="status">Nachrichten werden geladen …</p>';
        toggleElement(el('more'), false);
        el('read').disabled = true;
    }
    try {
        const result = await fetch(ENDPOINT + (params.toString() ? '?' + params : ''));
        if (!result.ok) throw new Error('Inbox unavailable');
        const data = await result.json();
        if (current !== generation) return;
        items = more ? [...items, ...data.items] : data.items;
        cursor = data.next;
        displayCount(data.unread);
        render();
    } catch {
        if (current !== generation) return;
        if (more) return showToast('Weitere Nachrichten konnten nicht geladen werden.', 'danger');
        el('list').innerHTML = loadError({
            title: 'Posteingang konnte nicht geladen werden.',
            action: '<button type="button" class="btn btn-accent" data-click="reloadInbox">Wiederholen</button>'
        });
    }
}

export function showInboxSection() {
    showElement(el('section'));
    const bell = document.getElementById('nav-inbox');
    bell.setAttribute('aria-current', 'page');
    onRouteLeave(() => {
        generation++;
        bell.removeAttribute?.('aria-current');
    });
    el('title').focus();
    el('filter').innerHTML = '<option value="">Alle Kategorien</option>' +
        Object.entries(CATEGORIES).map(([id, label]) => `<option value="${id}">${escapeHtml(label)}</option>`).join('');
    el('filter').value = category;
    return load();
}

async function change(selected, remove = false) {
    if (!selected.length || busy) return;
    const current = generation;
    if (remove && !await showConfirmDialog('Diese Nachricht aus deinem Posteingang löschen?', 'Löschen')) return;
    if (current !== generation) return;
    busy = true;
    try {
        // Bound each batch to the IDs in view when the user clicked.
        for (let offset = 0; offset < selected.length; offset += 50) {
            const batch = selected.slice(offset, offset + 50);
            const ids = batch.map(item => item.id);
            const result = await fetch(ENDPOINT + (remove ? '' : '/read'), {
                method: remove ? 'DELETE' : 'PUT',
                headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
                body: JSON.stringify({ ids })
            });
            if (!result.ok) throw new Error('Inbox update failed');
            if (current !== generation) return;
            displayCount(unread - batch.filter(item => !item.readAt).length);
            if (remove) items = items.filter(item => !ids.includes(item.id));
            else for (const item of batch) item.readAt = new Date().toISOString();
        }
        render();
        el('title').focus({ preventScroll: true });
    } catch {
        if (current !== generation) return;
        showToast('Nachrichten konnten nicht geändert werden.', 'danger');
        await load();
    } finally {
        busy = false;
    }
}

async function openInboxTarget(button) {
    const item = items.find(row => row.id === button.dataset.notice);
    if (!item) return;
    const current = generation;
    try {
        const response = await fetch(ENDPOINT + '/' + encodeURIComponent(item.id) + '/target');
        if (!response.ok) throw new Error('Unavailable');
        const { type, id } = await response.json();
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Unknown ID');
        const profile = ['directory', 'groups'].includes(id) ? id : 'profile';
        const routes = { event: 'event/' + id, poll: 'poll/' + id, profile, plugin: 'p/' + id, game: 'p/spielesuche', news: 'community/' + id };
        if (!Object.hasOwn(routes, type)) throw new Error('Unknown destination');
        if (current !== generation) return;
        if (!item.readAt) await change([item]);
        if (current === generation) navigateTo(routes[type]);
    } catch {
        if (current === generation) showToast('Dieser Eintrag ist nicht mehr verfügbar oder für dich nicht sichtbar.', 'warning');
    }
}

registerActions({
    filterInbox: select => { category = select.value; return load(); },
    reloadInbox: () => load(),
    moreInbox: () => load(true),
    readInboxItem: button => change(items.filter(item => item.id === button.dataset.notice && !item.readAt)),
    readInboxPage: () => change(items.filter(item => !item.readAt)),
    deleteInboxItem: button => change(items.filter(item => item.id === button.dataset.notice), true),
    openInboxTarget
});
