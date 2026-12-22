/** Scope editing to one date. The server verifies each right again on every request. */
import { backLink } from '../core/components.js';
import { state } from '../core/state.js';
import { programEditor, readProgram } from './program.js';
import { teamPanel, forgetEventTeams } from './teams.js';
import { attendanceButton, stopAttendance } from './attendance.js';
import { reportButton } from './reports.js';
import { registerActions } from '../core/actions.js';
import { navigateTo, onRouteLeave } from '../core/router.js';
import { escapeHtml, showToast } from '../core/ui.js';

const byId = id => document.getElementById(id);
const root = '/api/event-management';
const panel = () => byId('event-management-content');
const back = `<div>${backLink('event-management', 'Alle verwalteten Termine')}</div>`;
const statusText = { draft: 'Entwurf', active: 'Veröffentlicht', archived: 'Archiviert', cancelled: 'Abgesagt' };
const registrationText = { accepted: 'Angenommen', rejected: 'Abgelehnt', waitlisted: 'Warteliste',
    pending: 'Offen', tentative: 'Vielleicht', offered: 'Platz angeboten' };
let sequence = 0;
let currentId;
let gameOrigin;

async function request(path, method = 'GET', body) {
    const response = await fetch(path, method === 'GET' ? {} : {
        method, headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken }, body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error || 'Aktion fehlgeschlagen.'), { status: response.status });
    return data;
}

function report(error) {
    const message = error.status ? error.message : 'Die Veranstaltung ist derzeit nicht erreichbar.';
    if ([401, 403, 404].includes(error.status) || !currentId) {
        sequence++;
        currentId = null;
        panel().innerHTML = back + `<p class="alert alert-warning" role="alert">${escapeHtml(message)}</p>`;
        byId('event-management-title').focus();
    } else {
        showToast(message, 'danger');
    }
}

function renderList(data) {
    const create = data.canCreate ? '<a href="#event-management/new" class="btn btn-primary"><i class="bi bi-plus-lg me-1" aria-hidden="true"></i>Veranstaltung erstellen</a>' : '';
    return `<div class="page-actions">${backLink('events', 'Zur Eventübersicht')}${create}</div>` + (data.events.map(event => {
        const date = event.startDate ? new Date(event.startDate).toLocaleString('de-DE') : 'Termin offen';
        const scope = [event.rights.edit && 'Bearbeiten', event.rights.registrations && 'Anmeldungen'].filter(Boolean).join(' · ');
        return `<a href="#event-management/${encodeURIComponent(event.id)}" class="glass-card p-3 text-body text-decoration-none">
            <strong>${escapeHtml(event.title)}</strong>
            <div>${escapeHtml(date)} · ${statusText[event.status] || 'Veranstaltung'}</div>
            <small class="text-secondary">${scope}</small></a>`;
    }).join('') || '<p>Du verwaltest aktuell keine Termine.</p>');
}

function localTime(value) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19) : '';
}

function editor(event) {
    const publish = event.rights.publish && event.status === 'draft';
    return `<div class="glass-card p-3 d-grid gap-2">
        <label for="managed-title">Titel</label>
        <input id="managed-title" class="form-control" required maxlength="200" value="${escapeHtml(event.title || '')}">
        <label for="managed-description">Beschreibung</label>
        <textarea id="managed-description" class="form-control" maxlength="5000" rows="4">${escapeHtml(event.description || '')}</textarea>
        <label for="managed-category">Kategorie</label>
        <input id="managed-category" maxlength="100" class="form-control" value="${escapeHtml(event.category || '')}">
        ${gameOrigin ? `<p>Aus der Spielersuche · ${Number(event.maxParticipants)} Plätze${event.bannerUrl ? ' · Mit freigegebenem Banner' : ''}. Es werden keine Anmeldungen übernommen.</p>` : ''}
        <div class="row g-2">
          <label class="col-md-6">Beginn (Ortszeit)
            <input id="managed-start" type="datetime-local" step="1" class="form-control" value="${localTime(event.startDate)}"></label>
          <label class="col-md-6">Ende (Ortszeit)
            <input id="managed-end" type="datetime-local" step="1" class="form-control" value="${localTime(event.endDate)}"></label>
        </div>
        ${publish ? `<label for="managed-status">Sichtbarkeit</label><select class="form-select" id="managed-status">
            <option value="draft">Entwurf</option><option value="active">Veröffentlichen</option></select>` : ''}
        ${programEditor('managed', event.program)}
        <div><button id="managed-save" class="btn btn-primary" type="button" data-click="saveManagedEvent">Termin speichern</button></div>
    </div>`;
}

function grantRow(grant = {}) {
    return `<div class="d-flex flex-wrap gap-3 align-items-center mb-3" data-grant>
        <label>Discord-ID<input class="form-control" inputmode="numeric" name="organizer" maxlength="20" required
          pattern="[0-9]{17,20}" value="${escapeHtml(grant.userId || '')}"></label>
        <label><input class="form-check-input" type="checkbox" name="organizer-edit" ${grant.edit ? 'checked' : ''}> Bearbeiten</label>
        <label><input class="form-check-input" type="checkbox" name="organizer-registrations" ${grant.registrations ? 'checked' : ''}> Anmeldungen verwalten</label>
        <button type="button" class="btn btn-sm btn-outline-danger" data-click="removeEventOrganizer">Entfernen</button>
    </div>`;
}

function assignments(event) {
    return `<section class="glass-card p-3" id="managed-grants">
        <h4>Co-Organisation</h4>
        <p>Vergib mindestens ein Recht pro Mitglied. Das Entfernen wird mit dem Speichern wirksam.</p>
        <div id="managed-rows">${event.coOrganizers.map(grantRow).join('')}</div>
        <div class="d-flex flex-wrap gap-2">
          <button type="button" class="btn btn-secondary" id="managed-add" data-click="addEventOrganizer">Mitglied hinzufügen</button>
          <button type="button" class="btn btn-primary" id="managed-save-grants" data-click="saveEventOrganizers">Rechte speichern</button>
        </div>
    </section>`;
}

function registrations(rows, filter = '') {
    const label = filter ? ' · ' + registrationText[filter] : '';
    return `<section class="glass-card p-3" id="managed-registrations" data-filter="${filter}"><h4>Anmeldungen${label}</h4>
        ${rows.map(row => `<div class="d-flex gap-2 mb-2 flex-wrap align-items-end">
          <label class="flex-grow-1">${escapeHtml(row.name)} · ${registrationText[row.status] || 'Unbekannt'}
          <select class="form-select" aria-label="Neuer Status für ${escapeHtml(row.name)}">
            <option value="">Änderung wählen</option>
            <option value="accepted">Annehmen</option><option value="rejected">Ablehnen</option>
            <option value="waitlisted">Auf Warteliste setzen</option>
          </select></label>
          <button class="btn btn-secondary" type="button" data-click="saveManagedRegistration" data-id="${escapeHtml(row.id)}">Ändern</button>
        </div>`).join('') || '<p>Keine Anmeldungen vorhanden.</p>'}
    </section>`;
}

export async function showEventManagement(id, filter) {
    gameOrigin = null;
    stopAttendance();
    forgetEventTeams();
    const token = ++sequence;
    const heading = byId('event-management-title');
    byId('event-management-section').style.display = 'block';
    heading.textContent = 'Veranstaltungen verwalten';
    currentId = null;
    panel().textContent = 'Termine werden geladen …';
    onRouteLeave(() => {
        gameOrigin = null;
        stopAttendance();
        forgetEventTeams();
        sequence++;
        currentId = null;
        panel().innerHTML = '';
    });
    try {
        const path = root + '/' + encodeURIComponent(id);
        const data = await request(!id || id === 'new' ? root : path);
        if (sequence !== token) return;
        if (!id) {
            panel().innerHTML = renderList(data);
        } else {
            if (id === 'new' && !data.canCreate) throw Object.assign(new Error('Keine Berechtigung zum Erstellen.'), { status: 403 });
            const event = id === 'new' ? { title: '', status: 'draft', rights: { edit: true, publish: true } } : data;
            if (id === 'new' && /^spiel-[a-zA-Z0-9_-]+$/.test(filter || '')) {
                const draft = await request('/api/plugins/spielesuche/draft/' + encodeURIComponent(filter.slice(6)));
                if (sequence !== token) return;
                gameOrigin = { plugin: 'spielesuche', ref: draft.ref };
                Object.assign(event, draft.prefill);
            }
            const rows = event.rights.registrations ? (await request(path + '/registrations')).registrations : null;
            if (sequence !== token) return;
            currentId = id;
            if (rows && ['pending', 'offered'].includes(filter)) {
                heading.textContent = event.title;
                panel().innerHTML = `<div class="page-actions">${backLink('management/tasks', 'Zur Aufgabenliste')}
                    <a class="btn btn-secondary" href="#event-management/${encodeURIComponent(id)}">Alle Anmeldungen</a></div>
                    <div id="managed-message" role="status"></div>` + registrations(rows.filter(row => row.status === filter), filter);
                heading.focus();
                return;
            }
            heading.textContent = id === 'new' ? 'Veranstaltung erstellen' : 'Termin verwalten';
            panel().innerHTML = back + `<div><h3>${escapeHtml(event.title)}</h3>
                <span class="badge text-bg-secondary">${statusText[event.status] || 'Veranstaltung'}</span>
                ${event.series ? 'Serientermin · ' : ''}Alle Rechte und Änderungen gelten nur für diesen Termin.</div>
                <div id="managed-message" role="status"></div>`
                + (event.rights.edit ? editor(event) : '') + (event.rights.assign ? assignments(event) : '')
                + reportButton(event) + (rows ? attendanceButton(id) + teamPanel(id) + registrations(rows) : '');
        }
        heading.focus();
    } catch (error) {
        if (sequence === token) report(error);
    }
}

function message(text) {
    byId('managed-message').textContent = text;
    if (text) showToast(text, 'success');
}

async function save(button, path, body, after) {
    const token = sequence;
    if (!currentId || button.disabled) return;
    button.disabled = true;
    message('');
    try {
        const result = await request(path, currentId === 'new' ? 'POST' : 'PUT', body);
        if (sequence === token) after(result);
    } catch (error) {
        if (sequence === token) report(error);
    } finally {
        button.disabled = false;
    }
}

function saveManagedEvent(button) {
    if (!['managed-title', 'managed-start', 'managed-end'].every(id => byId(id).reportValidity())) return;
    const date = id => byId(id).value ? new Date(byId(id).value).toISOString() : '';
    const fields = {
        program: readProgram('managed'),
        title: byId('managed-title').value, description: byId('managed-description').value,
        startDate: date('managed-start'), endDate: date('managed-end'), category: byId('managed-category').value
    };
    if (byId('managed-status')) fields.status = byId('managed-status').value;
    if (currentId === 'new' && gameOrigin) fields.pluginOrigin = gameOrigin;
    return save(button, currentId === 'new' ? root : root + '/' + encodeURIComponent(currentId), fields, result => {
        message('Termin gespeichert.');
        if (currentId === 'new') navigateTo('event-management/' + encodeURIComponent(result.id));
        else {
            panel().querySelector('h3').textContent = result.title;
            if (result.status === 'active' && byId('managed-status')) {
                byId('managed-status').disabled = true;
                panel().querySelector('.badge').textContent = statusText.active;
            }
        }
    });
}

function saveEventOrganizers(button) {
    const coOrganizers = [];
    for (const row of panel().querySelectorAll('[data-grant]')) {
        const input = row.querySelector('[name=organizer]');
        if (!input.reportValidity()) return;
        coOrganizers.push({ userId: input.value, edit: row.querySelector('[name=organizer-edit]').checked,
            registrations: row.querySelector('[name=organizer-registrations]').checked });
    }
    return save(button, '/api/admin/events/' + encodeURIComponent(currentId) + '/organizers', { coOrganizers },
        () => message('Rechte gespeichert.'));
}

function saveManagedRegistration(button) {
    const select = button.parentElement.querySelector('select');
    if (!select.value) return select.focus();
    const path = root + '/' + encodeURIComponent(currentId) + '/registrations/' + encodeURIComponent(button.dataset.id);
    const filter = byId('managed-registrations').dataset.filter;
    return save(button, path, { status: select.value, ...(filter && { expectStatus: filter }) }, result => {
        if (result.warning) showToast(result.warning, 'warning');
        else message('Anmeldung gespeichert.');
        showEventManagement(currentId, filter);
    });
}

registerActions({
    saveManagedEvent, saveEventOrganizers, saveManagedRegistration,
    addEventOrganizer() {
        const rows = byId('managed-rows');
        rows.insertAdjacentHTML('beforeend', grantRow());
        rows.lastElementChild.querySelector('input').focus();
    },
    removeEventOrganizer(button) {
        button.closest('[data-grant]').remove();
        byId('managed-add').focus();
    }
});
