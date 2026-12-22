/** A scan only opens a confirmation. Revoke and attendance POSTs use session CSRF. */
import { state } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { escapeHtml, showToast, showConfirmDialog, toggleElement } from '../core/ui.js';
import { showEventDetail } from './detail.js';

const byId = id => document.getElementById(id);
let session;

export function attendanceButton(eventId) {
    return `<div><button type="button" class="btn btn-secondary" data-click="openEventAttendance" data-event-id="${escapeHtml(eventId)}"
        aria-haspopup="dialog"><i class="bi bi-qr-code me-1" aria-hidden="true"></i>Anwesenheit und QR-Check-in</button></div>`;
}

function resetScan(current, message = '') {
    clearTimeout(current.expiry);
    byId('attendance-code').textContent = message;
}

export function stopAttendance() {
    if (!session) return;
    clearTimeout(session.timer);
    resetScan(session);
    byId('attendance-members').innerHTML = '';
    byId('attendance-count').textContent = '';
    const { modal } = session;
    session = null;
    modal.hide();
}

async function request(path, method = 'GET', body = {}) {
    const response = await fetch(path, method === 'GET' ? {} : {
        method, headers: { 'X-CSRF-TOKEN': state.csrfToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
    return data;
}

function failure(current, error) {
    if (session !== current) return;
    if ([401, 403, 404].includes(error.status)) {
        stopAttendance();
        byId('event-management-content').textContent = 'Keine Berechtigung für diese Veranstaltung.';
    }
    showToast(error.status ? error.message : 'Die Anwesenheit ist nicht erreichbar.', 'danger');
}

async function refreshAttendance(current) {
    try {
        const data = await request(current.path);
        if (session !== current) return;
        byId('attendance-count').textContent = `${data.present} von ${data.total} anwesend · ${data.total - data.present} fehlen`;
        byId('attendance-members').innerHTML = data.people.map(row =>
            `<li class="d-flex justify-content-between gap-2 text-break py-2"><span>${escapeHtml(row.name)}${row.guest ? ' (Gast)' : ''}</span>
            <strong>${row.checkedIn ? 'Anwesend' : 'Fehlt'}</strong></li>`).join('');
        toggleElement(byId('attendance-issue'), data.running);
        toggleElement(byId('attendance-unavailable'), !data.running);
        if (!data.running) resetScan(current);
    } catch (error) {
        failure(current, error);
    }
    if (session === current) current.timer = setTimeout(() => refreshAttendance(current), 5000);
}

function openEventAttendance(button) {
    stopAttendance();
    const dialog = byId('attendanceDialog');
    const modal = bootstrap.Modal.getOrCreateInstance(dialog);
    const current = session = { modal, path: '/api/event-management/' + encodeURIComponent(button.dataset.eventId) + '/attendance' };
    toggleElement(byId('attendance-issue'), false);
    toggleElement(byId('attendance-unavailable'), false);
    dialog.addEventListener('hidden.bs.modal', () => {
        if (current === session) stopAttendance();
        if (button.isConnected) button.focus();
    }, { once: true });
    modal.show();
    refreshAttendance(current);
}

async function changeAttendanceQr(button) {
    const current = session;
    if (!current) return;
    button.disabled = true;
    const issue = button.id === 'attendance-issue';
    try {
        const result = await request(current.path + '/qr', issue ? 'POST' : 'DELETE');
        if (current !== session) return;
        resetScan(current, issue ? '' : 'QR-Code widerrufen.');
        if (!issue) return;
        const expiry = new Date(result.expiresAt);
        const image = document.createElement('img');
        image.className = 'img-fluid';
        image.alt = 'QR-Code für den persönlichen Check-in';
        image.src = result.image;
        const code = byId('attendance-code');
        code.textContent = 'Gültig bis ' + expiry.toLocaleTimeString('de-DE') + ' Uhr';
        code.prepend(image);
        current.expiry = setTimeout(() => resetScan(current, 'QR-Code abgelaufen.'), Math.max(0, expiry - Date.now()));
    } catch (error) {
        failure(current, error);
    } finally {
        button.disabled = false;
        if (session === current) button.focus();
    }
}

export async function confirmScannedEvent(id, token) {
    if (state.detailEventId !== id) return;
    const title = byId('detail-title').textContent;
    const confirmed = await showConfirmDialog('Deine Anwesenheit bei „' + title + '“ bestätigen?', 'Einchecken', { danger: false });
    if (!confirmed || state.detailEventId !== id) return;
    try {
        const result = await request('/api/events/' + encodeURIComponent(id) + '/checkin/qr', 'POST', { token });
        if (state.detailEventId !== id) return;
        showToast(result.alreadyCheckedIn ? 'Du bist schon eingecheckt.' : 'Anwesenheit bestätigt.', 'success');
        await showEventDetail(id);
    } catch (error) {
        showToast(error.status ? error.message : 'Check-in derzeit nicht erreichbar. Nutze den manuellen Code oder Discord.', 'warning');
    }
}

registerActions({ openEventAttendance, changeAttendanceQr });
