/** The API never serves archives or accepts operator-supplied file paths. */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { showPasswordDialog } from '../core/passwordDialog.js';
import { escapeHtml, showConfirmDialog, showToast } from '../core/ui.js';

const endpoint = '/api/admin/system/backups';
const date = value => new Date(value).toLocaleString('de-DE');
const status = item => item ? (item.ok ? 'Erfolgreich' : 'Fehlgeschlagen') + ' · ' + date(item.at) : 'Noch kein Durchlauf';
const el = id => document.getElementById('backup-' + id);

function archiveView(archive, data) {
    const checked = data.lastCheck?.ok && data.lastCheck.id === archive.id;
    const label = (archive.id === data.rollbackId ? 'Rückfallkopie · ' : '') + date(archive.createdAt);
    const id = escapeHtml(archive.id);
    return `<li class="glass-card system-card mb-2">
        <h5 class="system-card-title">${label}</h5>
        <p>${archive.documents} Dokumente · ${archive.images} Banner · ${Math.ceil(archive.bytes / 1024)} KB</p>
        <p class="text-secondary small">Kennung ${id}</p>
        <div class="d-flex flex-wrap gap-2">
            <button type="button" class="btn btn-secondary" data-click="verifyBackup" data-id="${id}"
              aria-label="Sicherung vom ${label} prüfen">Isoliert prüfen</button>
            ${checked && !data.pending ? `<button type="button" class="btn btn-danger-soft" data-click="prepareBackup" data-id="${id}">Wiederherstellung vormerken</button>` : ''}
        </div></li>`;
}

function render(view, data) {
    const { schedule, archives, pending } = data;
    view.innerHTML = `<div class="glass-card system-card">
        <h4 class="system-card-title">Lokale Sicherung · ${data.store === 'sqlite' ? 'SQLite' : 'PostgreSQL'}</h4>
        <p>Die Sicherung liegt geschützt auf diesem Server. Sie enthält vertrauliche Daten. Bewahre zusätzlich eine geschützte Kopie außerhalb dieses Servers auf.</p>
        <dl><dt>Letzte Sicherung</dt><dd>${status(data.lastRun)}</dd>
        <dt>Letzte Wiederherstellungsprüfung</dt><dd id="backup-check">${status(data.lastCheck)}</dd>
        <dt>Letzte Wiederherstellung</dt><dd>${status(data.lastRestore)}</dd></dl>
        <div class="d-flex flex-wrap gap-2">
          <button type="button" class="btn btn-accent" data-click="createBackup">Jetzt sichern</button>
          <button type="button" class="btn btn-secondary" data-click="reloadBackups">Aktualisieren</button>
        </div>
    </div>
    <div class="glass-card system-card mt-3">
        <h4 class="system-card-title">Zeitplan und Aufbewahrung</h4>
        <div class="form-check">
          <input type="checkbox" class="form-check-input" id="backup-enabled"${schedule.enabled ? ' checked' : ''}>
          <label class="form-check-label" for="backup-enabled">Täglich automatisch sichern</label>
        </div>
        <div class="row g-2 my-2">
          <div class="col-sm-6">
            <label class="form-label" for="backup-at">Uhrzeit in UTC</label>
            <input id="backup-at" class="form-control" type="time" required value="${escapeHtml(schedule.at)}">
          </div>
          <div class="col-sm-6">
            <label class="form-label" for="backup-keep">Anzahl Sicherungen (2–30)</label>
            <input id="backup-keep" class="form-control" type="number" min="2" max="30" required value="${schedule.keep}">
          </div>
        </div>
        <p class="text-secondary">Rückfallkopien und vorgemerkte Sicherungen bleiben zusätzlich erhalten.</p>
        <button type="button" class="btn btn-secondary" data-click="setBackupSchedule">Zeitplan speichern</button>
    </div>
    <h4 class="mt-4">Wiederherstellung</h4>
    <p>Prüfe die Sicherung zuerst isoliert. Sperre im <a href="#admin">Admin-Dashboard</a> unter Wartungsmodus die Anmeldung und Registrierung. Nach Bestätigung wird die Sicherung beim nächsten Neustart eingespielt. Zuvor erstellt DEMS eine Rückfallkopie. Der Wartungsmodus bleibt aktiv.</p>
    ${pending ? `<div class="glass-card system-card mb-2">
        <p role="status">Für den nächsten Neustart vorgemerkt ist ${escapeHtml(pending)}.</p>
        <button type="button" class="btn btn-danger-soft" data-click="cancelBackup">Vormerkung aufheben</button></div>` : ''}
    <ul class="list-unstyled">${archives.map(row => archiveView(row, data)).join('') || '<li>Es ist noch keine Sicherung vorhanden.</li>'}</ul>`;
}

async function request(method, path, body, message, done) {
    const view = el('view');
    if (!view || view.disabled) return;
    view.disabled = true;
    try {
        if (message) {
            const password = await showPasswordDialog(message);
            if (!password || view !== el('view')) return;
            body = { ...body, password };
        }
        el('progress').textContent = 'Sicherungsstatus wird aktualisiert …';
        const response = await fetch(endpoint + path, { method, cache: 'no-store',
            headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
            body: body && JSON.stringify(body) });
        const data = await response.json();
        if (view !== el('view')) return;
        if (!response.ok) {
            el('progress').textContent = data.error || 'Der Vorgang ist fehlgeschlagen.';
            return;
        }
        render(view, data);
        el('progress').textContent = data.busy ? 'Ein Sicherungsvorgang läuft. Aktualisiere den Status später.' : '';
        if (done) showToast(done, 'success');
    } catch {
        if (view === el('view')) el('progress').textContent = 'Verbindung unterbrochen. Bitte prüfe den Sicherungsstatus erneut.';
    } finally { view.disabled = false; }
}

export function showBackups() {
    document.getElementById('management-content').innerHTML = `<p id="backup-progress" role="status" aria-live="polite"></p>
        <fieldset id="backup-view"><legend class="visually-hidden">Sicherung und Wiederherstellung</legend>
        <button class="btn btn-secondary" data-click="reloadBackups">Erneut versuchen</button></fieldset>`;
    return request('GET', '');
}

registerActions({
    reloadBackups: () => request('GET', ''),
    createBackup: () => request('POST', '', {}, 'Sicherung mit dem Admin-Reset-Passwort starten.', 'Sicherung erstellt und geprüft.'),
    setBackupSchedule: () => {
        if (!el('at').reportValidity() || !el('keep').reportValidity()) return;
        const schedule = { enabled: el('enabled').checked, at: el('at').value, keep: Number(el('keep').value) };
        return request('PUT', '', { schedule }, 'Zeitplan und Aufbewahrung mit dem Admin-Reset-Passwort bestätigen.', 'Zeitplan gespeichert.');
    },
    verifyBackup: button => request('POST', '/verify', { id: button.dataset.id }, null, 'Wiederherstellung erfolgreich geprüft.'),
    prepareBackup: async button => {
        if (!await showConfirmDialog('Beim nächsten Neustart werden die aktuellen Daten ersetzt und alle Sitzungen beendet. Fortfahren?',
            'Wiederherstellung vormerken', { danger: true }) || !button.isConnected) return;
        return request('POST', '/restore', { id: button.dataset.id }, 'Mit dem Admin-Reset-Passwort für den nächsten Neustart bestätigen.', 'Wiederherstellung vorgemerkt.');
    },
    cancelBackup: () => request('DELETE', '/restore', {}, 'Vormerkung mit dem Admin-Reset-Passwort aufheben.', 'Vormerkung aufgehoben.')
});
