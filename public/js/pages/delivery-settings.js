/** Advanced member choices. Keep the three quick switches in sync after a successful save. */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { escapeHtml, showToast } from '../core/ui.js';
import { CATEGORIES } from './inbox.js';

const endpoint = '/api/user/notifications/settings';
const legacy = { reminders: 'reminder', changes: 'change', waitlist: 'waitlist' };
const el = suffix => document.getElementById('delivery-' + suffix);
const keys = Object.keys(CATEGORIES);
let generation = 0;

export function syncDeliverySwitch(kind, checked) {
    const field = el(legacy[kind] + '-discord');
    if (field) field.checked = checked;
}

function categoryRow(key) {
    const name = escapeHtml(CATEGORIES[key]);
    const toggle = (id, label) => `<td class="text-center align-middle"><input type="checkbox" class="form-check-input"
        id="delivery-${key}-${id}" aria-label="${name} – ${label}"></td>`;
    return `<tr><th scope="row" class="fw-normal">${name}</th>
        ${toggle('web', 'Website')}${toggle('discord', 'Discord')}</tr>`;
}

function form() {
    return `<p class="small text-muted">Auf der Website erscheinen Hinweise sofort. Für Discord kannst du die Zustellung planen.</p>
        <table class="table table-sm small mb-3">
            <caption class="visually-hidden">Kanäle pro Kategorie</caption>
            <thead><tr><th scope="col">Kategorie</th><th scope="col" class="text-center">Website</th>
                <th scope="col" class="text-center">Discord</th></tr></thead>
            <tbody>${keys.map(categoryRow).join('')}</tbody>
        </table>
        <label class="form-label" for="delivery-frequency">Discord-Nachrichten</label>
        <select class="form-select mb-3" id="delivery-frequency">
            <option value="instant">Sofort</option><option value="daily">Täglich um 9 Uhr</option>
            <option value="weekly">Montags um 9 Uhr</option>
        </select>
        <div class="form-check mb-2"><input type="checkbox" class="form-check-input" data-change="toggleDeliveryQuiet" id="delivery-quiet">
            <label class="form-check-label" for="delivery-quiet">Ruhezeit aktivieren</label></div>
        <div class="row g-2 mx-0">
            <div class="col-6"><label class="form-label" for="delivery-start">Von</label>
                <input type="time" class="form-control" id="delivery-start"></div>
            <div class="col-6"><label class="form-label" for="delivery-end">Bis</label>
                <input type="time" class="form-control" id="delivery-end"></div>
        </div>
        <p id="delivery-preview" role="status" class="small text-secondary mt-2"></p>
        <button type="button" class="btn btn-accent btn-sm" data-click="saveDeliverySettings" id="delivery-save">Auswahl speichern</button>`;
}

function toggleDeliveryQuiet() {
    for (const id of ['start', 'end']) el(id).disabled = !el('quiet').checked;
}

function display({ channels, frequency, quiet, nextDeliveryAt, timeZone }) {
    for (const key of keys) {
        for (const channel of ['web', 'discord']) el(key + '-' + channel).checked = channels[key]?.[channel] === true;
    }
    for (const [kind, type] of Object.entries(legacy)) {
        const toggle = document.getElementById('notify-' + kind + '-toggle');
        if (toggle && channels[type]) toggle.checked = channels[type].discord;
    }
    el('frequency').value = frequency;
    el('quiet').checked = Boolean(quiet);
    el('start').value = quiet?.start || '22:00';
    el('end').value = quiet?.end || '07:00';
    toggleDeliveryQuiet();
    const next = nextDeliveryAt ? new Date(nextDeliveryAt).toLocaleString('de-DE', {
        dateStyle: 'medium', timeStyle: 'short', timeZone
    }) : 'sofort';
    el('preview').textContent = Object.values(channels).some(pair => pair.discord)
        ? `Nächste Zustellung: ${next} (${timeZone})` : 'Discord-Nachrichten sind ausgeschaltet.';
}

export async function loadDeliverySettings() {
    const user = state.currentUser;
    const version = ++generation;
    el('panel').textContent = 'Wird geladen …';
    try {
        const response = await fetch(endpoint);
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (version !== generation || user !== state.currentUser) return;
        el('panel').innerHTML = form();
        display(data);
    } catch {
        if (version === generation) el('panel').innerHTML = `<p>Einstellungen konnten nicht geladen werden.</p>
            <button type="button" class="btn btn-outline-secondary" data-click="loadDeliverySettings">Erneut versuchen</button>`;
    }
}

async function saveDeliverySettings(button) {
    const quiet = el('quiet').checked ? { start: el('start').value, end: el('end').value } : null;
    if (quiet && (!quiet.start || !quiet.end || quiet.start === quiet.end)) {
        showToast('Wähle für Beginn und Ende unterschiedliche Uhrzeiten.', 'warning');
        el(quiet.start ? 'end' : 'start').focus();
        return;
    }
    const user = state.currentUser;
    const version = generation;
    const channels = Object.fromEntries(keys.map(key => [key, {
        web: el(key + '-web').checked, discord: el(key + '-discord').checked
    }]));
    button.disabled = true;
    try {
        const response = await fetch(endpoint, {
            method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
            body: JSON.stringify({ frequency: el('frequency').value, quiet, channels })
        });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (version !== generation || user !== state.currentUser) return;
        display(data);
        showToast('Versandeinstellungen gespeichert.', 'success');
    } catch {
        showToast('Versandeinstellungen konnten nicht gespeichert werden.', 'danger');
    } finally {
        button.disabled = false;
        if (version === generation && user === state.currentUser) button.focus();
    }
}

registerActions({ toggleDeliveryQuiet, saveDeliverySettings, loadDeliverySettings });
