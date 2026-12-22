/** The public reference only identifies a row within the signed-in member's list. */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { escapeHtml, showConfirmDialog, showToast, toggleElement } from '../core/ui.js';

const root = '/api/user/sessions';
const deviceLabels = new Map([
    ['phone', 'Smartphone'], ['tablet', 'Tablet'], ['desktop', 'Computer'], ['other', 'Gerät']
]);
const el = name => document.getElementById('sessions-' + name);
let generation = 0;

export function resetDeviceList() {
    generation++;
    const list = el('list');
    if (!list) return;
    list.innerHTML = '';
    toggleElement(el('others'), false);
}

export function deviceList(sessions) {
    return sessions.map(item => {
        const last = Date.parse(item.activeAt);
        const activity = Number.isFinite(last) ? 'Zuletzt aktiv am ' + new Date(last).toLocaleString('de-DE') : 'Keine Zeitangabe';
        return `<li class="d-flex flex-wrap justify-content-between align-items-center gap-2 my-3">
            <div><strong>${deviceLabels.get(item.device) || 'Gerät'}${item.current ? ' · Diese Sitzung' : ''}</strong>
            <small class="d-block text-secondary">${activity}</small></div>
            ${item.current ? '' : `<button type="button" class="btn btn-outline-danger btn-sm" data-click="revokeSession"
            data-reference="${escapeHtml(item.reference)}">Gerät abmelden</button>`}
        </li>`;
    }).join('');
}

async function listDevices() {
    resetDeviceList();
    const ticket = generation;
    const user = state.currentUser;
    if (!user) return;
    el('list').innerHTML = '<li>Sitzungen werden geladen …</li>';
    try {
        const response = await fetch(root, { cache: 'no-store' });
        if (!response.ok) throw new Error();
        const { sessions } = await response.json();
        if (ticket !== generation || user !== state.currentUser) return;
        el('list').innerHTML = deviceList(sessions);
        toggleElement(el('others'), sessions.some(row => !row.current));
    } catch {
        if (ticket === generation) el('list').innerHTML = '<li>Sitzungen konnten nicht abgerufen werden. Bitte versuche es erneut.</li>';
    }
}

async function revokeSession(button) {
    const target = button.dataset.reference;
    const user = state.currentUser;
    const all = target === 'others';
    if (!await showConfirmDialog(all ? 'Alle anderen Geräte abmelden? Diese Sitzung bleibt geöffnet.' :
        'Dieses Gerät abmelden? Dort ist danach eine erneute Anmeldung erforderlich.', 'Abmelden', { danger: true })) return;
    if (!user || user !== state.currentUser || !button.isConnected) return;
    button.disabled = true;
    try {
        const response = await fetch(root + '/' + encodeURIComponent(target), {
            method: 'DELETE', headers: { 'X-CSRF-TOKEN': state.csrfToken }
        });
        if (!response.ok) throw new Error();
        await listDevices();
        showToast(all ? 'Andere Sitzungen beendet.' : 'Sitzung beendet.', 'success');
        el('load').focus();
    } catch {
        showToast('Die Sitzung konnte nicht beendet werden.', 'danger');
    } finally { button.disabled = false; }
}

registerActions({ listDevices, revokeSession });
