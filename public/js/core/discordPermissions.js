/** Shared Discord permission report for setup, System and active plugin cards. */
import { registerActions } from './actions.js';
import { state } from './state.js';
import { escapeHtml } from './ui.js';

const requests = new Map();

function issueHtml(row) {
    const error = row.level === 'error';
    const icon = error ? 'x-octagon' : 'exclamation-triangle';
    return `<div class="rights-issue rights-${error ? 'error' : 'warning'}">
        <i class="bi bi-${icon}" aria-hidden="true"></i>
        <div><strong>${escapeHtml(row.title)}</strong>
            <div class="small">${escapeHtml(row.detail)}</div>
            <details><summary>So behebst du das</summary>
                <ol>${row.fix.map(step => `<li>${escapeHtml(step)}</li>`).join('')}</ol>
            </details>
        </div>
    </div>`;
}

function resultHtml(report, plugin) {
    const rows = report.checks.filter(row => !plugin || row.plugin === plugin || report.unavailable);
    const errors = rows.filter(row => row.level === 'error');
    const warnings = rows.filter(row => row.level === 'warning');
    const passed = rows.filter(row => row.level === 'ok');
    const stamp = new Date(report.checkedAt).toLocaleTimeString('de-DE');
    const summary = [
        errors.length ? `<span class="chip chip-danger">${errors.length} Fehler</span>` : '',
        warnings.length ? `<span class="chip chip-warning">${warnings.length} ${warnings.length === 1 ? 'Warnung' : 'Warnungen'}</span>` : '',
        !errors.length && !warnings.length && passed.length ? '<span class="chip chip-success">Keine Probleme</span>' : ''
    ].join('');
    return `<div class="d-flex flex-wrap align-items-center gap-2">${summary}
        <small class="text-secondary">${report.simulated ? 'Simulation · ' : ''}Geprüft um ${escapeHtml(stamp)}</small></div>
        ${!rows.length ? '<div class="small text-secondary">Keine Kanäle oder Rollen zur Prüfung eingerichtet.</div>' : ''}
        ${[...errors, ...warnings].map(issueHtml).join('')}
        ${passed.length ? `<details class="small"><summary>${passed.length} erfolgreich geprüft</summary>
            <ul>${passed.map(row => `<li>${escapeHtml(row.title)}</li>`).join('')}</ul></details>` : ''}`;
}

function selection() {
    const value = id => document.getElementById(id)?.value?.trim() || '';
    return {
        announceChannelId: value('setup-announce-channel'),
        eventCategoryId: value('setup-event-category'),
        threadSync: !!document.getElementById('setup-thread-sync')?.checked
    };
}

export async function checkPermissions(scope) {
    if (!['setup', 'plugins', 'overview', 'discord'].includes(scope)) return;
    const panels = [...document.querySelectorAll(`[data-permission-panel="${scope}"]`)];
    if (!panels.length) return;
    const setup = scope === 'setup';
    const id = (requests.get(scope) || 0) + 1;
    requests.set(scope, id);
    for (const panel of panels) {
        if (!panel.querySelector('[data-rights-result]')) {
            panel.innerHTML = `<div class="system-card-head">
                <strong><i class="bi bi-shield-check me-2" aria-hidden="true"></i>Discord-Rechte</strong>
                <button type="button" class="btn btn-sm btn-outline-secondary" data-click="recheckPermissions" data-rights-scope="${scope}">
                    <i class="bi bi-arrow-clockwise me-1" aria-hidden="true"></i>Rechte prüfen</button>
                </div>
                <div class="setup-hint">${setup ? 'Bot-Rolle und aktuelle Kanalauswahl' : scope === 'plugins' ? 'Gespeicherte Plugin-Einstellungen' : 'Bot-Rolle, konfigurierte Kanäle und aktive Plugins'}</div>
                <div class="rights-result" data-rights-result aria-live="polite"></div>`;
        }
        panel.querySelector('button').disabled = true;
        panel.querySelector('[data-rights-result]').textContent = 'Rechte werden geprüft …';
    }
    try {
        const res = await fetch(setup ? '/api/setup/discord-permissions' : '/api/admin/system/discord-permissions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
            body: JSON.stringify(setup ? selection() : {})
        });
        const report = await res.json();
        if (requests.get(scope) !== id) return;
        for (const panel of panels) {
            const result = panel.querySelector('[data-rights-result]');
            if (res.ok) result.innerHTML = resultHtml(report, panel.dataset.permissionPlugin);
            else result.textContent = report.error || 'Prüfung fehlgeschlagen. Bitte versuche es erneut.';
        }
    } catch {
        if (requests.get(scope) === id) for (const panel of panels)
            panel.querySelector('[data-rights-result]').textContent = 'Prüfung fehlgeschlagen. Prüfe die Verbindung zu DEMS und versuche es erneut.';
    } finally {
        if (requests.get(scope) === id) for (const panel of panels) panel.querySelector('button').disabled = false;
    }
}

registerActions({
    recheckPermissions: el => checkPermissions(el.dataset.rightsScope),
    setupPermissionChanged: (el, event) => {
        if (['setup-announce-channel', 'setup-event-category', 'setup-thread-sync'].includes(event.target.id))
            return checkPermissions('setup');
    }
});
