/** The audit list and live diagnostics are independent. Server redaction applies to exports too. */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { escapeHtml } from '../core/ui.js';

const byId = id => document.getElementById(id);
const endpoint = '/api/admin/audit-log';
const unavailable = 'Nicht verfügbar';
const date = value => value ? new Date(value).toLocaleString('de-DE') : unavailable;
const actor = id => id === 'system' ? 'System' : escapeHtml(id);
const status = { ok: 'In Ordnung', down: 'Gestört', degraded: 'Eingeschränkt', off: 'Aus', unknown: unavailable };
const bytes = value => Number.isFinite(value)
    ? new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 }).format(value / 1024) + ' KiB' : unavailable;

export function renderDiagnostics({ storage, services }) {
    return `<h3 class="h5">Systemdiagnose</h3>
        <dl class="d-flex flex-wrap gap-3 mb-2">
           <div><dt>Uploads</dt><dd>${bytes(storage.uploadsBytes)}</dd></div>
           <div><dt>Datenbank</dt><dd>${bytes(storage.dataBytes)}</dd></div>
           <div><dt>Speicherstand</dt><dd>${date(storage.updatedAt)}</dd></div>
        </dl>
        <ul class="list-unstyled">${services.map(row => `<li class="mb-2"><strong>${escapeHtml(row.label)}</strong> · ${status[row.state] || unavailable}
            <span class="text-secondary d-block">Letzte erfolgreiche Prüfung · ${date(row.lastSuccessAt)}</span></li>`).join('')}</ul>
        <div class="page-actions"><a class="btn btn-secondary btn-sm" href="#system">Dienste prüfen</a>
        <a class="btn btn-secondary btn-sm" href="#management/backup">Sicherungen</a>
        <a class="btn btn-secondary btn-sm" href="#management/import">Konfiguration importieren</a></div>`;
}

const summary = row => typeof row.details === 'string' ? row.details : JSON.stringify(row.details);

export function renderAuditResults({ data, meta }, filter) {
    if (!data.length) return '<p>Keine Einträge für diese Auswahl.</p>';
    const pageButton = (page, label) => `<button type="button" class="btn btn-secondary" data-click="pageAudit" data-page="${page}">${label}</button>`;
    return `<div class="d-flex flex-wrap gap-2 justify-content-between align-items-center mb-3">
            <strong>${meta.total} Einträge · Seite ${meta.page} von ${meta.totalPages}</strong>
            <a class="btn btn-secondary" id="audit-export" href="${endpoint}/export?${escapeHtml(filter)}" download>Auswahl als CSV</a>
        </div>
        <table class="data-table"><thead><tr><th scope="col">Zeitpunkt</th><th scope="col">Aktion</th>
            <th scope="col">Akteur</th><th scope="col">Details</th></tr></thead>
            <tbody>${data.map(row => `<tr><td data-label="Zeitpunkt">${date(row.timestamp)}</td>
                <td data-label="Aktion"><strong>${escapeHtml(row.action)}</strong>
                    ${row.targetId ? `<br>Ziel · ${escapeHtml(row.targetId)}` : ''}</td>
                <td data-label="Akteur">${actor(row.adminId)}</td>
                <td data-label="Details">${escapeHtml(summary(row))}</td></tr>`).join('')}</tbody></table>
        <div class="d-flex gap-2 mt-3">
            ${meta.page > 1 ? pageButton(meta.page - 1, 'Zurück') : ''}
            ${meta.page < meta.totalPages ? pageButton(meta.page + 1, 'Weiter') : ''}
        </div>`;
}

async function read(path) {
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw new Error();
    return response.json();
}

export async function showRecentActivity() {
    const target = byId('admin-recent-activity');
    const user = state.currentUser;
    if (!target || !user?.isAdmin) return;
    target.innerHTML = '';
    try {
        const { data } = await read(endpoint + '?limit=3');
        if (state.currentUser !== user || !data.length) return;
        target.innerHTML = `<div class="glass-card p-3 mb-4 text-break"><h3 class="h5">Letzte Aktivitäten</h3>
            <ul class="list-unstyled">${data.map(row => `<li><strong>${escapeHtml(row.action)}</strong> · ${actor(row.adminId)}
                <span class="text-secondary">${date(row.timestamp)}</span></li>`).join('')}</ul>
            <a class="btn btn-secondary btn-sm" href="#management/audit">Aktivitätsverlauf und Systemdiagnose</a></div>`;
    } catch { /* The full audit page stays reachable from the management navigation. */ }
}

const filters = { q: 'audit-query', actor: 'audit-actor', action: 'audit-action', from: 'audit-from', to: 'audit-to' };

async function loadAuditPage(page = 1, focus = true) {
    const target = byId('audit-results');
    const params = new URLSearchParams();
    for (const [key, id] of Object.entries(filters)) {
        const value = byId(id).value.trim();
        if (value) params.set(key, value);
    }
    const token = Symbol();
    target.current = token;
    target.textContent = 'Protokoll wird geladen …';
    try {
        const data = await read(`${endpoint}?${params}&limit=20&page=${page}`);
        if (!target.isConnected || target.current !== token) return;
        target.innerHTML = renderAuditResults(data, params.toString());
    } catch {
        if (target.current !== token) return;
        target.textContent = 'Das Protokoll ist nicht verfügbar. Bitte prüfe den Zeitraum und versuche es erneut.';
    }
    if (focus) target.focus();
}

async function loadDiagnostics() {
    const target = byId('audit-metrics');
    try {
        const data = await read('/api/admin/system/diagnostics');
        target.innerHTML = renderDiagnostics(data);
    } catch {
        target.textContent = 'Die Systemdiagnose ist derzeit nicht verfügbar.';
    }
}

export async function showManagementAudit(access) {
    if (!access.isAdmin) return;
    byId('management-content').innerHTML = `<div class="text-break">
        <section class="glass-card p-3 mb-3" id="audit-metrics">Systemdiagnose wird geladen …</section>
        <section class="glass-card p-3">
            <h3 class="h5">Aktivitätsverlauf</h3>
            <p class="text-secondary">Suche in den freigegebenen Protokolldaten. Das Enddatum zählt vollständig mit.</p>
            <div class="row g-2 mb-3">
              <label class="col-md-12">Suche<input class="form-control" type="search" maxlength="160" id="audit-query"></label>
              <label class="col-md-6">Akteur (Discord-ID oder system)<input class="form-control" maxlength="160" id="audit-actor"></label>
              <label class="col-md-6">Aktion (genauer Code)<input class="form-control" maxlength="160" id="audit-action"></label>
              <label class="col-md-6">Von (UTC)<input class="form-control" type="date" id="audit-from"></label>
              <label class="col-md-6">Bis (UTC)<input class="form-control" type="date" id="audit-to"></label>
            </div>
            <div class="d-flex flex-wrap gap-2 mb-3">
                <button class="btn btn-primary" id="audit-apply" data-click="searchAudit">Suchen</button>
                <button class="btn btn-secondary" id="audit-clear" data-click="resetAudit">Zurücksetzen</button>
            </div>
            <div tabindex="-1" id="audit-results" aria-live="polite"></div>
        </section></div>`;
    byId('audit-query').focus({ preventScroll: true });
    await Promise.all([loadDiagnostics(), loadAuditPage(1, false)]);
}

registerActions({
    searchAudit: () => loadAuditPage(),
    pageAudit: button => loadAuditPage(Number(button.dataset.page)),
    resetAudit() {
        for (const id of Object.values(filters)) byId(id).value = '';
        return loadAuditPage();
    }
});
