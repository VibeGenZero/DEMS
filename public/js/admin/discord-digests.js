/** Independent opt-in controls for public Discord digests and individual reports. */
import { registerActions } from '../core/actions.js';
import { escapeHtml, showToast } from '../core/ui.js';
import { communityRequest } from '../pages/community-api.js';
import { renderDiscordMessage } from './discord-preview.js';

const path = '/api/admin/bot/digests';
const el = key => document.getElementById('digest-' + key);
let version = 0;
let reviewed;

function options(items, selected, empty) {
    const known = !selected || items.some(item => item.id === selected);
    const rows = known ? items : [...items, { id: selected, name: 'Gespeicherter Kanal · ' + selected }];
    return '<option value="">' + empty + '</option>' + rows.map(item =>
        `<option value="${escapeHtml(item.id)}"${item.id === selected ? ' selected' : ''}>${escapeHtml(item.name)}</option>`).join('');
}

/** Loading the optional report list never blocks settings or other bot controls.
 * @returns {Promise<void>} -> Settled after hydration.
 */
export async function loadDigests() {
    const request = ++version;
    const root = el('panel');
    if (!root) return;
    reviewed = null;
    root.textContent = 'Discord-Übersichten werden geladen …';
    try {
        const { settings, channels } = await communityRequest(path);
        if (request !== version) return;
        const select = (kind, label) => `<label class="d-block">${label}
            <select class="form-select" id="digest-${kind}">${options(channels, settings[kind], 'Aus')}</select></label>`;
        root.innerHTML = `<h3 class="profile-heading"><i class="bi bi-calendar-week me-2"></i>Öffentliche Discord-Übersichten</h3>
            <p>Nur frei zugängliche Termine mit öffentlicher MiniPage-Vorschau erscheinen mit Titel, Start und Link. Der Wochenplan beginnt montags. Die Übersicht bleibt im selben Beitrag.</p>
            <div class="post-columns">${select('weekly', 'Wochenplan')}${select('overview', 'Dauerhafte Übersicht')}</div>
            <div class="mt-3"><button type="button" class="btn btn-primary" data-click="saveDigests">Auswahl speichern und jetzt aktualisieren</button></div>
            <p class="form-text" id="digest-result" role="status"></p>
            <details><summary>Rückblick für Discord freigeben</summary>
                <div class="d-grid gap-2 mt-3">
                    <label>Veröffentlichter Rückblick<select class="form-select" id="digest-report" data-change="reviewDigestReport"></select></label>
                    <label>Öffentlicher Textkanal<select class="form-select" id="digest-channel" data-change="reviewDigestReport">
                        ${options(channels, '', 'Kanal auswählen')}</select></label>
                    <div class="text-break" id="digest-preview" aria-live="polite"></div>
                    <label><input id="digest-approved" class="form-check-input" type="checkbox">
                        Diese Zusammenfassung für den ausgewählten Kanal freigeben</label>
                    <button class="btn btn-secondary" type="button" id="digest-send" data-click="sendDigestReport" disabled>Rückblick übertragen</button>
                </div>
            </details>`;
        const { reports } = await communityRequest('/api/event-reports');
        if (request === version) el('report').innerHTML = options(reports.map(item => ({
            id: item.id, name: item.title + ' · ' + new Date(item.startDate).toLocaleDateString('de-DE')
        })), '', reports.length ? 'Rückblick auswählen' : 'Noch keine Rückblicke');
    } catch {
        if (request !== version) return;
        if (el('report')) el('report').innerHTML = '<option value="">Rückblicke derzeit nicht verfügbar</option>';
        else root.innerHTML = '<button type="button" class="btn btn-secondary" data-click="loadDigests">Übersichten erneut laden</button>';
    }
}

async function saveDigests(button) {
    if (button.disabled) return;
    const result = el('result');
    const choices = [el('weekly'), el('overview'), button];
    choices.forEach(row => { row.disabled = true; });
    try {
        const { results, warnings } = await communityRequest(path, 'PUT', {
            weekly: el('weekly').value, overview: el('overview').value
        });
        if (Object.values(results).some(status => status !== 'sent')) {
            result.textContent = 'Gespeichert. Prüfe den Versand und die Kanalrechte, bevor du es erneut versuchst.';
        } else {
            result.textContent = Object.keys(results).length ? 'Auswahl gespeichert und Übersichten aktualisiert.' : 'Übersichten ausgeschaltet.';
        }
        if (warnings.length) result.textContent += ' ' + warnings.join(' ');
    } catch (error) {
        result.textContent = error.status ? error.message : 'Speichern fehlgeschlagen. Die Auswahl bleibt erhalten.';
    } finally { choices.forEach(row => { row.disabled = false; }); }
}

async function reviewDigestReport() {
    const request = ++version;
    const id = el('report').value;
    reviewed = null;
    el('approved').checked = false;
    el('send').disabled = true;
    el('preview').replaceChildren();
    if (!id) return;
    try {
        const { preview } = await communityRequest(path + '/report/' + encodeURIComponent(id));
        if (request !== version) return;
        reviewed = { id, preview };
        el('preview').innerHTML = renderDiscordMessage({ message: { components: [{ type: 10, content: preview }] } }, new Date());
        el('send').disabled = !el('channel').value;
    } catch (error) {
        if (request === version) el('preview').textContent = error.status ? error.message : 'Die Vorschau ist nicht verfügbar.';
    }
}

async function sendDigestReport(button) {
    if (!reviewed || button.disabled) return;
    if (!el('approved').checked) return showToast('Bestätige die Freigabe der Zusammenfassung.', 'warning');
    button.disabled = true;
    const request = version;
    try {
        await communityRequest(path + '/report/' + encodeURIComponent(reviewed.id), 'POST', {
            preview: reviewed.preview, channelId: el('channel').value, approved: true
        });
        if (request === version) el('approved').checked = false;
        showToast('Rückblick auf Discord aktualisiert.', 'success');
    } catch (error) {
        showToast(error.status ? error.message : 'Versand unklar. Prüfe den Kanal.', 'warning');
    } finally { if (request === version) button.disabled = false; }
}

registerActions({ loadDigests, saveDigests, reviewDigestReport, sendDigestReport });
