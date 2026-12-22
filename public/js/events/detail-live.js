/** Apply live changes in place. Input elements, selected guests and comment drafts are never replaced. */
import { state } from '../core/state.js';
import { watchLive } from '../core/live-refresh.js';
import { toggleElement } from '../core/ui.js';
import { loadDetailParticipants, renderSidebarAction, renderSidebarCapacity } from './detail.js';
import { eventHasSlots } from './slots.js';
import { renderTentativeAction } from './bench.js';

const byId = id => document.getElementById(id);
const membership = row => JSON.stringify([row.registered, row.status, !!row.asGuest, row.slotId, row.preferredSlotId,
    row.waitlistPosition, !!row.checkedIn, row.offer?.expiresAt]);
const occupancy = row => JSON.stringify([row.places, row.slotSummary || [], row.maxParticipants || 0]);
const full = event => !eventHasSlots(event) && event.maxParticipants > 0 && event.currentParticipants >= event.maxParticipants;

function refreshSlots(summary) {
    for (const card of document.querySelectorAll('#slot-picker-cards .slot-card')) {
        const slot = summary.find(item => item.id === card.dataset.slotId);
        if (!slot) continue;
        const count = card.querySelector('.slot-card-count');
        count.textContent = slot.taken + '/' + slot.capacity;
        const occupied = slot.taken >= slot.capacity;
        card.classList.toggle('full', occupied);
        const hint = card.querySelector('.slot-card-hint');
        if (occupied && !hint) {
            const message = document.createElement('span');
            message.className = 'slot-card-hint';
            message.textContent = 'voll – Ausweich/Warteliste';
            card.append(message);
        } else if (!occupied) hint?.remove();
    }
}

function refreshSeries(events) {
    for (const link of document.querySelectorAll('#detail-series-section .series-date-item')) {
        const date = events.find(row => link.hash === '#event/' + row.id);
        const count = link.querySelector('.series-date-participants');
        if (date && count) count.lastChild.textContent = String(date.currentParticipants) + (date.maxParticipants ? '/' + date.maxParticipants : '');
    }
}

// Both forms submit to the same locked registration endpoint. Reflect a changed
// capacity on the existing button instead of discarding the form in progress.
function updateAction(event, waitlistForm, fresh) {
    if (event.registrationClosed) {
        renderSidebarAction('none');
        renderTentativeAction(null);
        toggleElement(byId('detail-registration-closed'), true);
        return;
    }
    const waiting = full(event);
    const button = byId(waitlistForm ? 'waitlist-btn' : 'register-btn');
    if (!button.disabled) {
        button.innerHTML = waiting ? '<i class="bi bi-list-nested me-2"></i>Auf Warteliste setzen'
            : '<i class="bi bi-check-circle me-2"></i>Teilnehmen';
    }
    if (fresh) {
        renderSidebarAction(waitlistForm ? 'waitlist' : 'register');
        renderTentativeAction(event);
    }
    const count = event.waitlistCount;
    byId('detail-waitlist-count').textContent = count > 0 ? '(' + count + ' auf der Warteliste)' : '';
}

/**
 * Subscribe only after the viewer and the event detail have both been loaded.
 * @param {string} id -> Event ID.
 * @param {object} event -> Current event detail.
 * @param {object} initial -> Initial /my-registration response.
 * @param {object} renderers -> Existing registration state and form renderers.
 */
export function watchDetail(id, event, initial, { showRegistration, showInputs }) {
    const viewer = state.currentUser?.id;
    let previous = initial;
    let waitlistForm = full(event);
    const notice = byId('detail-live-notice');
    notice.textContent = '';
    watchLive('/api/events/live?id=' + encodeURIComponent(id), {
        ready: () => state.detailEventId === id && state.currentUser?.id === viewer,
        status: message => { notice.textContent = message; },
        apply({ events }) {
            const row = events.find(item => item.id === id);
            if (!row?.registration) return;
            const registered = row.registration.registered;
            const changed = membership(previous) !== membership(row.registration);
            const placesChanged = occupancy(event) !== occupancy(row);
            const reopened = event.registrationClosed && !row.registrationClosed;
            Object.assign(event, row);
            if (event.seriesId) refreshSeries(events);
            if (placesChanged) {
                renderSidebarCapacity(event);
                refreshSlots(row.slotSummary);
                loadDetailParticipants(id);
            }
            if (changed) {
                for (const area of ['detail-registered', 'detail-offer', 'detail-tentative', 'checkin-section',
                    'detail-register-area', 'detail-waitlist', 'detail-registration-closed', 'detail-ended', 'tentative-btn']) {
                    toggleElement(byId(area), false);
                }
                if (registered) showRegistration(id, event, row.registration);
            }
            if (registered) {
                toggleElement(byId('unregister-btn'), !row.unregisterClosed);
                toggleElement(byId('detail-unregister-closed'), row.unregisterClosed);
            } else if (!event.eligibilityError) {
                if ((previous.registered || reopened) && !row.registrationClosed) {
                    toggleElement(byId('detail-registration-closed'), false);
                    waitlistForm = full(event);
                    showInputs(id, event);
                }
                if (placesChanged || row.registrationClosed || reopened) updateAction(event, waitlistForm, reopened);
            }
            previous = row.registration;
        }
    });
}
