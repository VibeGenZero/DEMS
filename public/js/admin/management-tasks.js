/** One scoped request supplies both counts and controls. */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { escapeHtml } from '../core/ui.js';

const endpoint = '/api/management/tasks';
const get = id => document.getElementById(id);
const when = iso => new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
const categories = {
    pending: 'Offene Anmeldungen', offered: 'Angebote bis morgen', announcements: 'Fehlgeschlagene Ankündigungen',
    suggestions: 'Offene Vorschläge'
};

function shortcuts({ drafts }, access) {
    const links = [];
    const editor = access.isAdmin ? 'event-editor' : 'event-management';
    if (access.isAdmin || access.permissions.includes('events.manage')) {
        links.push(`<a class="btn btn-primary" href="#${editor}/new"><i class="bi bi-plus-lg me-2"></i>Event erstellen</a>`);
    }
    if (access.isAdmin) links.push('<a class="btn btn-secondary" href="#management/import">Konfiguration importieren</a>');
    if (drafts.length) {
        links.push(`<details class="w-100"><summary>Entwurf fortsetzen (${drafts.length})</summary><ul class="mt-2">
            ${drafts.map(row => `<li><a href="#${editor}/${encodeURIComponent(row.id)}">${escapeHtml(row.title)}</a></li>`).join('')}</ul></details>`);
    }
    return links.length ? `<div class="d-flex gap-2 flex-wrap mb-3">${links.join('')}</div>` : '';
}

function taskBody(row) {
    if (row.kind === 'suggestions') {
        return `<ul>${row.entries.map(item => `<li>${escapeHtml(item.name)}</li>`).join('')}</ul>
            <a class="btn btn-secondary btn-sm" href="#p/event-submissions"><i class="bi bi-inbox me-2" aria-hidden="true"></i>Vorschläge prüfen</a>`;
    }
    if (row.kind === 'announcements') {
        return `<p>Versuch vom ${when(row.failedAt)}</p>
           <button class="btn btn-secondary" data-click="announceEvent" data-event-id="${escapeHtml(row.id)}">Ankündigung öffnen</button>`;
    }
    const link = `<a class="btn btn-secondary btn-sm" href="#event-management/${encodeURIComponent(row.id)}/${row.kind}"><i class="bi bi-people me-2" aria-hidden="true"></i>Gefilterte Teilnehmerliste</a>`;
    if (row.kind === 'offered') {
        return `<ul>${row.entries.map(item => `<li>${escapeHtml(item.name)} · bis ${when(item.deadline)}</li>`).join('')}</ul>${link}`;
    }
    return `<fieldset data-event="${escapeHtml(row.id)}">
        <legend class="visually-hidden">Anmeldungen für ${escapeHtml(row.title)}</legend>
        ${row.entries.map(item => `<label class="d-block mb-2"><input class="form-check-input me-2" type="checkbox"
            value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</label>`).join('')}
        <div class="d-flex flex-wrap gap-2 align-items-center mb-3">
            <span>Auswahl</span>
            <button type="button" class="btn btn-primary" data-click="decideTasks" data-action="accept">Annehmen</button>
            <button type="button" class="btn btn-secondary" data-click="decideTasks" data-action="waitlist">Auf Warteliste setzen</button>
            <button type="button" class="btn btn-outline-danger" data-click="decideTasks" data-action="reject">Ablehnen</button>
        </div></fieldset>${link}`;
}

export function renderManagementTasks(data, access) {
    const counts = Object.entries(categories).filter(([key]) => access.isAdmin || ['pending', 'offered'].includes(key))
        .map(([key, name]) => `<span>${name} <strong id="task-count-${key}">${Number(data.counts[key]) || 0}</strong></span>`);
    return `<div class="text-break">
        ${shortcuts(data, access)}
        <div class="d-flex gap-3 flex-wrap mb-3">${counts.join('')}</div>
        ${data.suggestionsUnavailable ? '<p role="status">Die Event-Vorschläge sind gerade nicht erreichbar.</p>' : ''}
        ${data.items.map(row => `<article class="glass-card p-3 mb-3">
            <div class="d-flex flex-wrap gap-2 justify-content-between mb-2">
                <strong>${categories[row.kind]}</strong>
                ${row.deadline ? `<span class="text-secondary"><i class="bi bi-clock me-1"></i>${when(row.deadline)}</span>` : ''}
            </div>
            ${row.title ? `<h3 class="h5">${escapeHtml(row.title)}</h3>` : ''}
            ${taskBody(row)}
        </article>`).join('') || '<p class="text-secondary">Aktuell gibt es keine offenen Aufgaben.</p>'}
    </div>`;
}

async function refresh(root, options = {}) {
    if (root.busy || !root.isConnected) return;
    root.busy = true;
    const feedback = get('task-feedback');
    const body = get('task-list');
    const user = state.currentUser;
    const live = () => root.isConnected && state.currentUser === user;
    let message = '';
    if (options.decision) {
        try {
            const { id, action, ids } = options.decision;
            const response = await fetch(endpoint + '/' + encodeURIComponent(id), {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
                body: JSON.stringify({ action, ids })
            });
            const result = await response.json();
            message = response.ok ? (result.warning || [
                `${result.changed} Anmeldungen bearbeitet.`,
                result.full ? `${result.full} ohne freien Platz. Bitte prüfe die Warteliste.` : '',
                result.skipped ? `${result.skipped} übersprungen. Bitte prüfe die Voraussetzungen.` : ''
            ].filter(Boolean).join(' ')) : result.error;
        } catch {
            message = 'Die Entscheidung konnte nicht bestätigt werden.';
        }
    }
    try {
        if (!live()) return;
        const response = await fetch(endpoint, { cache: 'no-store' });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!live()) return;
        const html = renderManagementTasks(data, user);
        if (!options.silent || root.previous !== html) {
            const checked = new Set(Array.from(body.querySelectorAll('input:checked'), input => input.value));
            const focused = body.contains(document.activeElement);
            body.innerHTML = html;
            root.previous = html;
            if (options.silent) {
                for (const input of body.querySelectorAll('input')) input.checked = checked.has(input.value);
                message = 'Die Aufgaben wurden aktualisiert.';
            }
            if (focused || !options.silent) get('task-refresh').focus({ preventScroll: true });
        }
        if (message || !options.silent) feedback.textContent = message;
    } catch {
        if (live()) {
            body.innerHTML = '';
            root.previous = '';
            feedback.textContent = 'Die Aufgaben konnten nicht geladen werden. Bitte aktualisiere die Liste.';
        }
    } finally {
        root.busy = false;
    }
}

export async function showManagementTasks(access) {
    if (!access.canOrganize && !access.isAdmin) return;
    const parent = get('management-content');
    parent.innerHTML = `<div id="managed-tasks">
        <button id="task-refresh" class="btn btn-secondary mb-2" data-click="refreshTasks"><i class="bi bi-arrow-clockwise me-1"></i>Aktualisieren</button>
        <p id="task-feedback" role="status">Aufgaben werden geladen …</p>
        <div id="task-list"></div></div>`;
    const root = get('managed-tasks');
    await refresh(root);
    const poll = () => {
        if (!root.isConnected) return;
        if (!document.hidden) refresh(root, { silent: true });
        window.setTimeout(poll, 30000);
    };
    window.setTimeout(poll, 30000);
}

registerActions({
    refreshTasks: () => refresh(get('managed-tasks')),
    decideTasks(button) {
        const fieldset = button.closest('fieldset');
        const ids = Array.from(fieldset.querySelectorAll('input:checked'), input => input.value);
        if (!ids.length) {
            get('task-feedback').textContent = 'Wähle mindestens eine Anmeldung aus.';
            fieldset.querySelector('input').focus();
            return;
        }
        return refresh(get('managed-tasks'), { decision: { action: button.dataset.action, id: fieldset.dataset.event, ids } });
    }
});
