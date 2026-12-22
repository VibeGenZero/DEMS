/** The preview belongs to the mounted form. Replacing the file invalidates it. */
import { state } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { showPasswordDialog } from '../core/passwordDialog.js';
import { escapeHtml, toggleElement } from '../core/ui.js';

const previews = new WeakMap();
const api = '/api/admin/system/transfer';
const labels = {
    SERVER_NAME: 'Servername', TIMEZONE: 'Zeitzone', DISCORD_THREAD_SYNC: 'Kommentarabgleich',
    DISCORD_ANNOUNCE_CHANNEL_ID: 'Ankündigungskanal', DISCORD_EVENT_CATEGORY_ID: 'Event-Kategorie'
};
const el = name => document.getElementById('transfer-' + name);

export function showConfigTransfer() {
    document.getElementById('management-content').innerHTML = `<div class="glass-card system-card">
        <h4 class="system-card-title">Einstellungen exportieren</h4>
        <p>Die JSON-Datei enthält Servername, Zeitzone, Ankündigungskanal, Event-Kategorie und Kommentarabgleich. Zugangsdaten und Mitgliederdaten bleiben auf diesem Server.</p>
        <a class="btn btn-secondary" href="${api}" download="dems-einstellungen.json"><i class="bi bi-download" aria-hidden="true"></i> JSON herunterladen</a>
        </div><div class="glass-card system-card mt-3">
        <h4 class="system-card-title">Einstellungen importieren</h4>
        <p id="transfer-help">Nach der Auswahl wird die Datei nur geprüft. Werte aus der Umgebung sind gesperrt. Zum Übernehmen brauchst du das Admin-Reset-Passwort.</p>
        <label for="transfer-file" class="form-label">Konfigurationsdatei bis 32 KB</label>
        <input id="transfer-file" type="file" class="form-control" accept=".json,application/json" aria-describedby="transfer-help" data-change="previewConfigFile">
        <div class="mt-3" id="transfer-result" role="status" aria-live="polite"></div>
        <button id="transfer-submit" type="button" class="btn btn-accent is-hidden mt-3" data-click="confirmConfigFile">Änderungen übernehmen</button>
        <button id="transfer-repeat" type="button" class="btn btn-secondary is-hidden mt-3" data-click="retryConfigFile">Erneut prüfen</button>
        </div>`;
}

function renderDiff(plan) {
    const value = input => input ? escapeHtml(input) : 'nicht gesetzt';
    const name = key => escapeHtml(labels[key] || key);
    const blocked = plan.locked.length ? `<p>Durch die Umgebung gesperrt sind ${plan.locked.map(name).join(', ')}.</p>` : '';
    const problems = plan.errors.map(row => `<li><strong>${name(row.key)}</strong> ${escapeHtml(row.message)}</li>`).join('');
    if (problems) return blocked + '<p>Bitte korrigiere die Datei.</p><ul>' + problems + '</ul>';
    if (!plan.changes.length) return blocked + '<p>Keine Änderungen erforderlich.</p>';
    return blocked + '<dl>' + plan.changes.map(row => `<dt>${name(row.key)}</dt>
        <dd>Von „${value(row.before)}“ auf „${value(row.after)}“${row.restart ? ' (Neustart erforderlich)' : ''}</dd>`).join('') + '</dl>';
}

async function submit(input, path, body) {
    const response = await fetch(api + path, {
        method: path ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
        body: JSON.stringify(body)
    });
    const data = await response.json();
    if (input !== el('file')) return null;
    if (!response.ok) throw new Error(data.error || 'Die Anfrage ist fehlgeschlagen.');
    return data;
}

async function previewConfigFile(input) {
    if (!input || input.disabled) return;
    const source = input.files[0];
    previews.delete(input);
    toggleElement(el('submit'), false);
    toggleElement(el('repeat'), false);
    el('result').textContent = '';
    if (!source) return;
    if (source.size > 32768) {
        el('result').textContent = 'Die Datei darf höchstens 32 KB groß sein.';
        return;
    }
    input.disabled = true;
    el('result').textContent = 'Die Datei wird geprüft …';
    try {
        const file = JSON.parse(await source.text());
        if (input !== el('file')) return;
        const plan = await submit(input, '/preview', { file });
        if (!plan) return;
        el('result').innerHTML = renderDiff(plan);
        if (plan.ticket) {
            previews.set(input, { ticket: plan.ticket, file });
            toggleElement(el('submit'), true);
        }
    } catch (error) {
        if (input === el('file')) {
            el('result').textContent = error instanceof SyntaxError ? 'Bitte wähle eine gültige JSON-Datei.' : 'Die Vorschau konnte nicht geladen werden.';
            toggleElement(el('repeat'), true);
        }
    } finally {
        input.disabled = false;
    }
}

async function confirmConfigFile(button) {
    const input = el('file');
    const snapshot = previews.get(input);
    if (!snapshot || button.disabled) return;
    button.disabled = true;
    input.disabled = true;
    try {
        const password = await showPasswordDialog('Geprüfte Einstellungen übernehmen? Gib dein Admin-Reset-Passwort ein.');
        if (!password || input !== el('file')) return;
        const result = await submit(input, '', { ...snapshot, password });
        if (!result) return;
        previews.delete(input);
        toggleElement(button, false);
        input.value = '';
        el('result').textContent = 'Einstellungen übernommen.' + (result.restart ? ' Bitte starte DEMS neu.' : '');
    } catch (error) {
        if (input !== el('file')) return;
        previews.delete(input);
        toggleElement(button, false);
        toggleElement(el('repeat'), true);
        el('result').textContent = error instanceof TypeError ? 'Verbindung unterbrochen. Prüfe den aktuellen Stand.' : error.message;
    } finally {
        input.disabled = false;
        button.disabled = false;
    }
}

registerActions({ previewConfigFile, retryConfigFile: () => previewConfigFile(el('file')), confirmConfigFile });
