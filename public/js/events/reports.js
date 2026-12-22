/** Draft and published views use the same presentation and a separate protected API. */
import { backLink } from '../core/components.js';
import { registerActions } from '../core/actions.js';
import { escapeHtml, renderMarkdownSafe, showToast, toggleElement } from '../core/ui.js';
import { onRouteLeave } from '../core/router.js';
import { state } from '../core/state.js';
import { eventEnd } from './cards.js';
import { editorialTools } from '../admin/editorial.js';

const byId = id => document.getElementById(id);
let requestId = 0;

export function reportButton(event) {
    const end = eventEnd(event);
    if (!event.id || !event.rights.edit || !end || end > new Date() || !['active', 'archived'].includes(event.status)) return '';
    return `<section class="glass-card p-3" id="report-editor" data-id="${escapeHtml(event.id)}">
        <h4>Ergebnisse und Rückblick</h4>
        <button type="button" class="btn btn-secondary" data-click="openEventReport">Rückblick bearbeiten</button>
    </section>`;
}

function reportHtml(data) {
    const standings = data.rows.map(row => `<li class="d-flex gap-2 py-2 align-items-start text-break">
        <strong>${escapeHtml(String(row.rank))}.</strong><span>${escapeHtml(row.name)}</span><span class="ms-auto">${escapeHtml(row.value)}</span></li>`).join('');
    const gallery = data.gallery.map(image => `<a class="col-12 col-md-6" href="/api/site/media/${encodeURIComponent(image.id)}">
        <img class="img-fluid rounded" loading="lazy" src="/api/site/media/${encodeURIComponent(image.id)}/preview" alt="${escapeHtml(image.alt)}"></a>`).join('');
    return `<article class="text-break"><h3>${escapeHtml(data.title)}</h3>
       <div>${renderMarkdownSafe(data.summary)}</div>
       ${standings ? '<h4>Ergebnisse</h4><ol class="list-unstyled">' + standings + '</ol>' : ''}
       ${gallery ? '<div class="row g-2">' + gallery + '</div>' : ''}
       ${data.feedback ? `<p>Feedback · ${Number(data.feedback.average).toLocaleString('de-DE')} von 5 Sternen aus ${Number(data.feedback.count)} Bewertungen</p>` : ''}
       </article>`;
}

function resultRow(row) {
    return `<fieldset class="d-flex flex-wrap gap-2 align-items-end mb-3">
        <label>Rang<input class="form-control" type="number" min="1" max="10000" name="report-rank" value="${escapeHtml(String(row.rank))}"></label>
        <label>Anzeigename<input class="form-control" maxlength="100" name="report-name" value="${escapeHtml(row.name || '')}"></label>
        <label>Wert (optional)<input class="form-control" maxlength="100" name="report-value" value="${escapeHtml(row.value || '')}"></label>
        <button type="button" class="btn btn-sm btn-secondary" data-click="removeReportRow">Entfernen</button>
    </fieldset>`;
}

function drawEditor(panel, data) {
    const { summary, rows, gallery, feedback } = data.draft || { rows: [], gallery: [] };
    const choices = data.media.map(image => `<label class="form-check">
        <input type="checkbox" class="form-check-input" name="report-gallery" value="${escapeHtml(image.id)}" ${gallery.includes(image.id) ? 'checked' : ''}>
        <span class="text-break">${escapeHtml(image.alt)}</span></label>`).join('');
    panel.innerHTML = `<div class="d-grid gap-2" data-input="reportChanged" data-change="reportChanged">
        <h4>Rückblick · ${data.published ? 'Veröffentlicht' : 'Entwurf'}</h4>
        <label>Zusammenfassung<textarea class="form-control" rows="4" id="report-summary" maxlength="5000">${escapeHtml(summary || '')}</textarea></label>
        ${editorialTools('feedback', panel.dataset.id)}
        <div id="report-rows">${rows.map(resultRow).join('')}</div>
        <div><button type="button" class="btn btn-sm btn-secondary" data-click="addReportRow">Ergebnis hinzufügen</button></div>
        <details><summary>Freigegebene Galeriebilder</summary>${choices || 'Keine Bilder verfügbar.'}</details>
        <label><input type="checkbox" class="form-check-input" id="report-feedback" ${feedback ? 'checked' : ''}>
          Durchschnitt ab drei Bewertungen anzeigen, falls das Feedback-Plugin aktiv ist</label>
        <div class="d-flex flex-wrap gap-2">
           <button type="button" class="btn btn-secondary" data-click="saveEventReport">Vorschau speichern</button>
           ${data.published ? '<button type="button" class="btn btn-outline-danger" data-click="withdrawEventReport">Veröffentlichung zurückziehen</button>' : ''}
        </div>
        ${data.preview ? `<div id="report-preview" tabindex="-1"><h4>Gespeicherte Vorschau</h4>
            ${reportHtml(data.preview)}
            <button type="button" class="btn btn-primary" data-click="publishEventReport">Vorschau veröffentlichen</button></div>` : ''}
    </div>`;
}

async function edit(button, method, fields) {
    const panel = button.closest('#report-editor');
    if (!panel) return;
    button.disabled = true;
    try {
        const path = '/api/event-management/' + encodeURIComponent(panel.dataset.id) + '/report';
        const suffix = ['POST', 'DELETE'].includes(method) ? '/publish' : '';
        const response = await fetch(path + suffix, method === 'GET' ? {} : {
            method, headers: { 'X-CSRF-TOKEN': state.csrfToken, 'Content-Type': 'application/json' },
            body: JSON.stringify(fields || {})
        });
        const data = await response.json();
        if (!panel.isConnected) return;
        if (!response.ok) {
            if ([401, 403, 404].includes(response.status)) byId('event-management-content').textContent = data.error;
            return showToast(data.error, 'danger');
        }
        drawEditor(panel, data);
        if (method === 'GET') byId('report-summary').focus();
        else {
            byId('report-preview')?.focus();
            showToast({ PUT: 'Entwurf gespeichert.', POST: 'Rückblick veröffentlicht.', DELETE: 'Rückblick zurückgezogen.' }[method], 'success');
        }
    } catch { showToast('Rückblick ist gerade nicht erreichbar.', 'danger'); }
    finally { button.disabled = false; }
}

function reportChanged() {
    const preview = byId('report-preview');
    if (preview) toggleElement(preview, false);
}

function saveEventReport(button) {
    const rows = [...byId('report-rows').children].map(row => ({
        rank: Number(row.querySelector('[name=report-rank]').value), name: row.querySelector('[name=report-name]').value,
        value: row.querySelector('[name=report-value]').value
    }));
    const gallery = [...document.querySelectorAll('[name=report-gallery]:checked')].map(input => input.value);
    return edit(button, 'PUT', { rows, gallery, summary: byId('report-summary').value, feedback: byId('report-feedback').checked });
}

export async function showEventReports(id) {
    const token = ++requestId;
    const panel = byId('event-reports-content');
    byId('event-reports-section').style.display = 'block';
    panel.textContent = 'Rückblicke werden geladen …';
    onRouteLeave(() => {
        requestId++;
        panel.innerHTML = '';
    });
    try {
        const response = await fetch('/api/event-reports' + (id ? '/' + encodeURIComponent(id) : ''));
        const data = await response.json();
        if (token !== requestId) return;
        if (!response.ok) panel.textContent = data.error;
        else if (id) panel.innerHTML = `<div>${backLink('event-reports', 'Alle Rückblicke')}</div>` + reportHtml(data);
        else panel.innerHTML = data.reports.map(item => `<a class="text-break" href="#event-reports/${encodeURIComponent(item.id)}">
            ${escapeHtml(item.title)} · ${new Date(item.startDate).toLocaleDateString('de-DE')}</a>`).join('') || '<p>Noch keine veröffentlichten Rückblicke.</p>';
        byId('event-reports-title').focus();
    } catch {
        if (token === requestId) panel.textContent = 'Rückblicke sind gerade nicht erreichbar.';
    }
}

registerActions({
    saveEventReport, reportChanged,
    openEventReport: button => edit(button, 'GET'),
    publishEventReport: button => edit(button, 'POST'),
    withdrawEventReport: button => edit(button, 'DELETE'),
    addReportRow() {
        const rows = byId('report-rows');
        rows.insertAdjacentHTML('beforeend', resultRow({ rank: rows.childElementCount + 1 }));
        rows.lastElementChild.querySelector('input').focus();
        reportChanged();
    },
    removeReportRow(button) {
        button.closest('fieldset').remove();
        byId('report-editor').querySelector('[data-click=addReportRow]').focus();
        reportChanged();
    }
});
