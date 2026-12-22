/** Compound gates live alongside the legacy single role group. */
import { state } from '../core/state.js';
import { escapeHtml, showToast } from '../core/ui.js';
import { registerActions } from '../core/actions.js';

const byId = id => document.getElementById(id);
const groups = {
    allRoles: 'Alle genannten Rollen',
    anyRoles: 'Mindestens eine dieser Rollen',
    attended: 'Bestätigte Teilnahme mit Check-in bei allen gewählten Terminen'
};
let loadId = 0;

function choices(key, list, selected = []) {
    const options = new Map(list.map(row => [row.id, row.name]));
    for (const id of selected) if (!options.has(id)) options.set(id, key === 'attended' ? 'Gespeicherter Termin' : 'Unbekannte Rolle');
    return [...options].map(([id, name]) => `<label class="form-check">
        <input type="checkbox" class="form-check-input" value="${escapeHtml(id)}" data-label="${escapeHtml(name)}"
          data-requirement="${key}" data-change="describeRequirements" ${selected.includes(id) ? 'checked' : ''}>
        <span class="form-check-label text-break">${escapeHtml(name)}</span></label>`).join('');
}

function selected(key) {
    return [...document.querySelectorAll('[data-requirement="' + key + '"]:checked')];
}

export function readRequirements() {
    return Object.fromEntries(Object.keys(groups).map(key => [key, selected(key).map(input => input.value)]));
}

function describeRequirements() {
    const lines = [];
    for (const [key, label] of Object.entries(groups)) {
        const names = selected(key).map(input => input.dataset.label);
        if (names.length) lines.push(label + ' · ' + names.join(', '));
    }
    byId('requirement-description').textContent = lines.join(' UND ') || 'Keine zusätzlichen Bedingungen.';
}

export function showRequirements(spec = {}) {
    loadId++;
    const roles = state.cachedRoles.filter(role => !role.managed);
    byId('wizard-requirements').innerHTML = `<details ${Object.values(spec).some(list => list.length) ? 'open' : ''}>
        <summary>Zusätzliche Teilnahmebedingungen</summary>
        <p>Alle gewählten Gruppen gelten gemeinsam und zusätzlich zum Zugang oben.</p>
        ${Object.entries(groups).map(([key, title]) => `<fieldset class="mt-2"><legend class="fs-6">${title}</legend>
              ${key === 'attended' ? '<button class="btn btn-sm btn-secondary mb-2" type="button" data-click="choosePriorDates">Termine auswählen</button>' : ''}
              <div id="requirement-${key}">${choices(key, key === 'attended' ? [] : roles, spec[key])}</div>
            </fieldset>`).join('')}
        <p class="form-text" id="requirement-description" role="status"></p></details>`;
    describeRequirements();
    if (spec.attended?.length) choosePriorDates();
}

async function choosePriorDates(button) {
    const token = ++loadId;
    try {
        const res = await fetch('/api/admin/all-events');
        if (!res.ok) throw new Error();
        const events = await res.json();
        if (token !== loadId) return;
        const candidates = events.filter(event => event.id !== byId('event-edit-id').value && ['active', 'archived'].includes(event.status))
            .map(event => ({ id: event.id, name: event.title + (event.startDate ? ' · ' + new Date(event.startDate).toLocaleString('de-DE') : '') }));
        const container = byId('requirement-attended');
        container.innerHTML = choices('attended', candidates, readRequirements().attended) || '<p>Keine Termine vorhanden.</p>';
        describeRequirements();
        if (button) container.querySelector('input')?.focus();
    } catch {
        if (token === loadId) showToast('Termine konnten nicht geladen werden.', 'warning');
    }
}

registerActions({ describeRequirements, choosePriorDates });
