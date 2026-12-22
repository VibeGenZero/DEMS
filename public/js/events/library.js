/** Private bookmarks, recent dates and explainable suggestions. */
import { renderDateTile } from './cards.js';
import { state } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { onRouteLeave } from '../core/router.js';
import { escapeHtml, toggleElement, showToast } from '../core/ui.js';

const endpoint = '/api/user/event-library';
const byId = id => document.getElementById(id);
let requestId = 0;
let detailId = 0;

async function change(path, method) {
    const response = await fetch(endpoint + path, { method, headers: { 'X-CSRF-TOKEN': state.csrfToken } });
    if (!response.ok) throw new Error('Die Änderung konnte nicht gespeichert werden.');
    return response.json();
}

async function library({ eventId, signal } = {}) {
    const response = await fetch(endpoint + (eventId ? '?event=' + encodeURIComponent(eventId) : ''), { signal });
    if (!response.ok) throw new Error('Die Merkliste ist gerade nicht erreichbar.');
    return response.json();
}

function bookmarkLabel(saved) {
    return `<i class="bi bi-bookmark${saved ? '-fill' : ''} me-1" aria-hidden="true"></i>${saved ? 'Gemerkt' : 'Merken'}`;
}

function listRows(events, favorites = null) {
    const now = new Date();
    return `<ul class="event-links">${events.map(event => {
        const saved = favorites?.has(event.id);
        const date = event.startDate ? new Date(event.startDate).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : 'Termin offen';
        return `<li>
           <a class="event-link" href="#event/${encodeURIComponent(event.id)}">
             ${renderDateTile(event, now)}
             <span><strong>${escapeHtml(event.title)}</strong>
               <small>${escapeHtml(date)}${event.reason ? ' · ' + escapeHtml(event.reason) : ''}</small>
             </span>
             ${favorites ? '' : '<i class="bi bi-chevron-right" aria-hidden="true"></i>'}
           </a>
           ${favorites ? `<button type="button" class="btn btn-sm btn-secondary" aria-pressed="${saved}"
             aria-label="${saved ? 'Aus Merkliste entfernen' : 'Merken'} · ${escapeHtml(event.title)}"
             data-click="toggleEventBookmark" data-event-id="${escapeHtml(event.id)}">${bookmarkLabel(saved)}</button>` : ''}
        </li>`;
    }).join('')}</ul>`;
}

export async function renderDiscoveryWidget(signal, { nextEvent, week = [] } = {}) {
    const { favorites, recommendations } = await library({ signal });
    const known = new Set([...favorites, ...week].map(event => event.id));
    if (nextEvent) known.add(nextEvent.id);
    const suggestions = recommendations.filter(event => !known.has(event.id)).slice(0, 3);
    if (!suggestions.length && !favorites.length) return '';
    return `<h3><i class="bi bi-bookmark me-2" aria-hidden="true"></i>Für dich</h3>
        ${favorites.length ? '<h4>Gemerkt</h4>' + listRows(favorites.slice(0, 3)) : ''}
        ${suggestions.length ? '<h4>Vorschläge</h4>' + listRows(suggestions) : ''}
        <a class="btn btn-secondary btn-sm widget-action" href="#event-library">Merkliste und Verlauf</a>`;
}

function sections(data) {
    const saved = new Set(data.favorites.map(row => row.id));
    return [
        ['favorites', 'Gemerkt', 'Deine Merkliste ist leer.'],
        ['recent', 'Zuletzt geöffnet', 'Dein Verlauf ist leer.'],
        ['recommendations', 'Vorschläge für dich', 'Derzeit keine passenden Termine.']
    ].map(([id, title, empty]) => `<section class="glass-card card-padded" id="library-${id}">
        <h3 tabindex="-1">${title}</h3>
        ${data[id].length ? listRows(data[id], saved) : `<p class="text-secondary mb-0">${empty}</p>`}
        ${id === 'recent' && data.recent.length ? '<button type="button" class="btn btn-sm btn-secondary widget-action" data-click="clearEventHistory">Verlauf löschen</button>' : ''}
    </section>`).join('');
}

export async function showEventLibrary(area) {
    const token = ++requestId;
    const content = byId('library-content');
    byId('event-library-section').style.display = 'block';
    content.textContent = 'Termine werden geladen …';
    onRouteLeave(() => {
        requestId++;
        content.innerHTML = '';
    });
    try {
        const data = await library();
        if (token !== requestId) return;
        content.innerHTML = sections(data);
        (area ? byId(area).querySelector('h3') : byId('library-title')).focus();
    } catch {
        if (token === requestId) content.textContent = 'Die Merkliste ist gerade nicht erreichbar.';
    }
}

export function resetEventLibraryTools() {
    detailId++;
    toggleElement(byId('detail-library-tools'), false);
    toggleElement(byId('detail-similar'), false);
    byId('detail-similar').innerHTML = '';
}

function setBookmark(button, saved) {
    button.setAttribute('aria-pressed', String(saved));
    button.innerHTML = bookmarkLabel(saved);
}

export async function recordEventVisit(event) {
    if (event.status !== 'active' || !state.csrfToken) return;
    if (event.accessMode === 'role-required' && event.requiredRoles?.length &&
        !event.requiredRoles.some(role => state.currentUser?.roles?.includes(role))) return;
    const token = ++detailId;
    try {
        const result = await change('/recent/' + encodeURIComponent(event.id), 'PUT');
        if (token !== detailId) return;
        const button = byId('detail-bookmark');
        button.dataset.eventId = event.id;
        setBookmark(button, result.saved);
        toggleElement(byId('detail-library-tools'), true);
        const { recommendations } = await library({ eventId: event.id });
        if (token !== detailId || !recommendations.length) return;
        byId('detail-similar').innerHTML = '<h3>Ähnliche Events</h3>' + listRows(recommendations.slice(0, 3));
        toggleElement(byId('detail-similar'), true);
    } catch { /* Optional, e.g. when a date is already over. */ }
}

async function toggleEventBookmark(button) {
    const saved = button.getAttribute('aria-pressed') === 'true';
    const area = button.closest('section')?.id;
    const eventId = button.dataset.eventId;
    button.disabled = true;
    try {
        const result = await change('/favorites/' + encodeURIComponent(eventId), saved ? 'DELETE' : 'PUT');
        if (!button.isConnected || eventId !== button.dataset.eventId) return;
        if (button.id === 'detail-bookmark') setBookmark(button, result.saved);
        else if (byId('event-library-section').style.display === 'block') await showEventLibrary(area);
        showToast(result.saved ? 'Termin gemerkt.' : 'Termin von der Merkliste entfernt.', 'success');
    } catch {
        showToast('Die Merkliste konnte nicht geändert werden.', 'danger');
    } finally {
        button.disabled = false;
    }
}

async function clearEventHistory(button) {
    button.disabled = true;
    try {
        await change('/recent', 'DELETE');
        if (button.isConnected) await showEventLibrary('library-recent');
    } catch {
        showToast('Der Verlauf konnte nicht gelöscht werden.', 'danger');
    } finally {
        button.disabled = false;
    }
}

registerActions({ toggleEventBookmark, clearEventHistory });
