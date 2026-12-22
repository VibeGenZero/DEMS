/** Stable destinations in the event page and a server-generated public event link. */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { showToast, toggleElement } from '../core/ui.js';
import { stopCountdown } from './countdown.js';
import { recordEventVisit, resetEventLibraryTools } from './library.js';
import { eventEnd } from './cards.js';
import { showProgram, stopProgram } from './program.js';

const byId = id => document.getElementById(id);

export function resetEventTools() {
    stopProgram();
    resetEventLibraryTools();
    stopCountdown(byId('detail-countdown-area'));
    for (const id of ['detail-countdown-area', 'detail-schedule', 'detail-gallery', 'detail-series-section',
        'sidebar-location-row', 'sidebar-organizers-row', 'sidebar-date-row', 'sidebar-time-row', 'sidebar-duration-row', 'sidebar-creator-row']) {
        const node = byId(id);
        node.innerHTML = '';
        if (id !== 'detail-series-section') node.style.display = 'none';
    }
    for (const id of ['detail-link-people', 'detail-link-discussion', 'event-share-open', 'detail-manage']) toggleElement(byId(id), false);
    byId('event-share-url').value = '';
    if (byId('eventShareModal').classList.contains('show')) bootstrap.Modal.getInstance(byId('eventShareModal'))?.hide();
}

export function prepareEventShare(event) {
    if (event.hasReport && !event.eligibilityError) {
        byId('detail-gallery').innerHTML = `<a href="#event-reports/${encodeURIComponent(event.id)}">Ergebnisse und Rückblick ansehen</a>`;
        toggleElement(byId('detail-gallery'), true);
    }
    showProgram(event.timeline);
    const end = eventEnd(event);
    if (!end || end >= new Date()) recordEventVisit(event);
    const manage = byId('detail-manage');
    manage.href = '#event-management/' + encodeURIComponent(event.id);
    toggleElement(manage, Boolean(event.management?.edit || event.management?.registrations));
    toggleElement(byId('event-share-open'), Boolean(event.shareUrl));
    byId('event-share-url').value = event.shareUrl || '';
}

function openEventShare() {
    byId('event-share-feedback').textContent = 'Zum Öffnen ist eine Anmeldung erforderlich.';
    byId('event-share-qr').src = '/api/events/' + encodeURIComponent(state.detailEventId) + '/share-qr';
    toggleElement(byId('event-share-native'), typeof navigator.share === 'function');
    bootstrap.Modal.getOrCreateInstance(byId('eventShareModal')).show();
}

async function nativeEventShare() {
    try {
        await navigator.share({ url: byId('event-share-url').value });
    } catch (error) {
        if (error.name !== 'AbortError') showToast('Teilen ist nicht verfügbar. Kopiere den Link stattdessen.', 'warning');
    }
}

async function copyEventLink() {
    const field = byId('event-share-url');
    try {
        await navigator.clipboard.writeText(field.value);
        byId('event-share-feedback').textContent = 'Eventlink kopiert.';
    } catch {
        field.focus();
        field.select();
        byId('event-share-feedback').textContent = 'Kopiere den markierten Link.';
    }
}

function jumpEventArea(button) {
    const target = byId(button.dataset.target);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start', behavior: 'instant' });
}

registerActions({ jumpEventArea, openEventShare, copyEventLink, nativeEventShare });
