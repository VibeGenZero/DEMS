import { state } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { escapeHtml, showToast } from '../core/ui.js';

const byId = id => document.getElementById(id);
let editor;
let people = [];
let preview;

export function teamPanel(id) {
    return `<section class="glass-card p-3" id="team-panel" data-id="${escapeHtml(id)}">
        <h4>Teams</h4>
        <button type="button" class="btn btn-secondary" data-click="openEventTeams">Einteilung öffnen</button>
        <div id="team-content" class="mt-2"></div>
    </section>`;
}

export function forgetEventTeams() {
    editor = null;
    preview = null;
    people = [];
}

async function action(button, suffix, body) {
    const target = button.closest('#team-panel');
    if (!target || button.disabled) return;
    button.disabled = true;
    try {
        const path = '/api/event-management/' + encodeURIComponent(target.dataset.id) + '/teams' + suffix;
        const response = await fetch(path, !body ? {} : {
            method: 'POST', headers: { 'X-CSRF-TOKEN': state.csrfToken, 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const result = await response.json();
        if (!target.isConnected) return;
        if (response.ok) return result;
        if ([403, 401, 404].includes(response.status)) {
            forgetEventTeams();
            byId('event-management-content').textContent = result.error;
        }
        if (response.status === 409) {
            preview = null;
            byId('team-output').textContent = result.error;
        }
        showToast(result.error, 'danger');
    } catch {
        showToast('Teameinteilung ist nicht erreichbar.', 'danger');
    } finally {
        button.disabled = false;
    }
}

function teamRow({ name, capacity }) {
    return `<div class="d-flex flex-wrap gap-2 mb-2 align-items-end" data-team>
        <label>Teamname<input name="team-name" class="form-control" maxlength="60" value="${escapeHtml(name)}"></label>
        <label>Plätze<input name="team-capacity" type="number" min="0" max="10000" class="form-control" value="${escapeHtml(String(capacity))}"></label>
        <button type="button" class="btn btn-sm btn-secondary" data-click="removeEventTeam">Entfernen</button>
    </div>`;
}

function settings() {
    return [...byId('team-settings').querySelectorAll('[data-team]')].map(row => ({
        name: row.querySelector('[name=team-name]').value,
        capacity: Number(row.querySelector('[name=team-capacity]').value)
    }));
}

function personLabel(row) {
    return escapeHtml([row.name, row.guest ? 'Gast' : '', row.slotName].filter(Boolean).join(' · '));
}

function pins() {
    return [...byId('team-people').querySelectorAll('select')].filter(select => select.value !== '')
        .map(select => ({ id: select.dataset.id, team: Number(select.value) }));
}

function renderPeople(fixed = []) {
    const teams = settings();
    const picked = new Map(fixed.map(entry => [entry.id, entry.team]));
    byId('team-people').innerHTML = people.map(row => `<label class="col-md-6">${personLabel(row)}
        <select class="form-select" data-id="${escapeHtml(row.id)}" data-change="discardTeamPreview">
           <option value="">Nicht festgelegt</option>
           ${teams.map((team, index) => `<option value="${index}"${picked.get(row.id) === index ? ' selected' : ''}>${escapeHtml(team.name)}</option>`).join('')}
        </select></label>`).join('') || '<p>Keine Zusagen vorhanden.</p>';
}

function assignedPeople(assignment) {
    return assignment.teams.flatMap((group, team) => group.members.map(id => ({ id, team })));
}

function resultView(result, title) {
    const labels = new Map(people.map(person => [person.id, personLabel(person)]));
    const names = members => members.map(id => labels.get(id)).join(', ') || 'Noch niemand';
    byId('team-output').innerHTML = `<h5>${title}</h5>
        <ul>${result.teams.map(team => `<li><strong>${escapeHtml(team.name)}</strong> (${team.members.length}) · ${names(team.members)}</li>`).join('')}</ul>
        ${result.unassigned.length ? `<p class="alert alert-warning">Ohne Platz · ${names(result.unassigned)}</p>` : ''}
        ${preview ? `<div class="d-flex gap-2 flex-wrap">
           <button class="btn btn-secondary" type="button" data-click="correctTeamPreview">Manuell korrigieren</button>
           <button class="btn btn-primary" type="button" data-click="confirmEventTeams">Einteilung übernehmen</button></div>` : ''}`;
    byId('team-output').focus();
}

async function openEventTeams(button) {
    const data = await action(button, '');
    if (!data) return;
    forgetEventTeams();
    people = data.people;
    editor = byId('team-content');
    const teams = data.assignment?.teams || ['Team 1', 'Team 2', 'Team 3'].map(name => ({ name, capacity: 0 }));
    editor.innerHTML = `<p>Nur Zusagen und bestätigte Gäste zählen. Null Plätze bedeutet unbegrenzt.</p>
        <div id="team-settings" data-change="renameEventTeam" data-input="discardTeamPreview">${teams.map(teamRow).join('')}</div>
        <button type="button" class="btn btn-sm btn-secondary" data-click="addEventTeam">Team hinzufügen</button>
        <h5 class="mt-3">Feste Zuordnungen</h5>
        <div id="team-people" class="row g-2 mb-3"></div>
        <label>Verteilung<select id="team-mode" data-change="discardTeamPreview" class="form-select">
            <option value="balanced">Nach Größe und Slots ausgleichen</option>
            <option value="random">Zufällig auslosen</option>
            <option value="manual">Nur feste Zuordnungen</option>
        </select></label>
        <button type="button" class="btn btn-secondary" data-click="previewEventTeams">Vorschau erstellen</button>
        <div id="team-output" role="status" tabindex="-1" class="mt-3"></div>`;
    renderPeople();
    if (data.assignment) resultView(data.assignment, 'Gespeichert');
    byId('team-settings').querySelector('input').focus();
}

function discardTeamPreview() {
    if (!preview) return;
    preview = null;
    byId('team-output').textContent = 'Geändert. Erstelle eine neue Vorschau.';
}

function correctTeamPreview() {
    renderPeople(assignedPeople(preview));
    byId('team-mode').value = 'manual';
    discardTeamPreview();
    byId('team-people').querySelector('select')?.focus();
}

async function previewEventTeams(button) {
    const input = { mode: byId('team-mode').value, fixed: pins(), teams: settings() };
    const result = await action(button, '/preview', input);
    if (!result) return;
    preview = result;
    people = result.people;
    renderPeople(input.fixed);
    resultView(result, 'Vorschau');
}

async function confirmEventTeams(button) {
    if (!preview) return;
    const saved = await action(button, '/confirm', { token: preview.token });
    if (!saved) return;
    preview = null;
    resultView(saved, 'Gespeichert');
}

registerActions({
    openEventTeams, previewEventTeams, confirmEventTeams, correctTeamPreview, discardTeamPreview,
    addEventTeam() {
        const rows = byId('team-settings');
        if (rows.childElementCount >= 32) return showToast('Höchstens 32 Teams möglich.', 'warning');
        rows.insertAdjacentHTML('beforeend', teamRow({ name: 'Team ' + (rows.childElementCount + 1), capacity: 0 }));
        rows.lastElementChild.querySelector('input').focus();
        discardTeamPreview();
        renderPeople(pins());
    },
    removeEventTeam(button) {
        const row = button.closest('[data-team]');
        const index = [...row.parentElement.children].indexOf(row);
        const fixed = pins().filter(pin => pin.team !== index);
        for (const pin of fixed) if (pin.team > index) pin.team--;
        row.remove();
        discardTeamPreview();
        renderPeople(fixed);
        editor.querySelector('[data-click=addEventTeam]').focus();
    },
    renameEventTeam() {
        discardTeamPreview();
        renderPeople(pins());
    }
});
