/** Keep all seven drafts until the server confirms the save. */
import { state } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { showToast } from '../core/ui.js';
import { renderDiscordMessage } from './discord-preview.js';

const endpoint = '/api/admin/bot-messages';
const el = key => document.getElementById('msg-' + key);
let drafts;
let catalog;
let generation = 0;

async function request(path, method = 'GET', body) {
    const response = await fetch(endpoint + path, {
        method, cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
        body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Vorlage konnte nicht verarbeitet werden.');
    return data;
}

function clearPreview() {
    generation++;
    el('error').textContent = '';
    el('preview').replaceChildren();
}

function selectBotMessage() {
    clearPreview();
    const kind = el('kind').value;
    el('template').value = drafts[kind] || '';
    el('template').placeholder = catalog.defaults[kind];
    el('variables').textContent = 'Platzhalter · ' + catalog.variables[kind].map(key => '{' + key + '}').join('  ');
}

function editBotMessage() {
    clearPreview();
    drafts[el('kind').value] = el('template').value;
}

function fail(error) {
    el('error').textContent = error instanceof TypeError ? 'Keine Verbindung. Die Eingaben bleiben erhalten.' : error.message;
    el('error').focus();
}

async function previewBotMessage() {
    clearPreview();
    const version = generation;
    try {
        const { content } = await request('/preview', 'POST', { kind: el('kind').value, template: el('template').value });
        if (generation !== version) return;
        el('preview').innerHTML = renderDiscordMessage({ message: { components: [{ type: 10, content }] } }, new Date());
        el('preview').focus();
    } catch (error) {
        if (generation === version) fail(error);
    }
}

/** Open only after both reads succeed to prevent saving over a failed read.
 * @returns {Promise<void>} -> Settles when the modal starts to open.
 */
export async function showBotMessagesModal() {
    const version = ++generation;
    try {
        const [saved, options] = await Promise.all([request(''), request('/catalog')]);
        if (generation !== version) return;
        drafts = saved;
        catalog = options;
        el('kind').value = 'registration';
        selectBotMessage();
        const dialog = document.getElementById('botMessagesModal');
        dialog.addEventListener('shown.bs.modal', () => el('kind').focus(), { once: true });
        dialog.addEventListener('hidden.bs.modal', clearPreview, { once: true });
        bootstrap.Modal.getOrCreateInstance(dialog).show();
    } catch {
        showToast('Vorlagen konnten nicht geladen werden. Versuche es erneut.', 'danger');
    }
}

/** Save a single snapshot, preserving all inputs on validation errors.
 * @returns {Promise<void>} -> Settles after the request.
 */
export async function saveBotMessages() {
    if (el('save').disabled) return;
    editBotMessage();
    const version = generation;
    const controls = [el('save'), el('kind'), el('template')];
    controls.forEach(control => { control.disabled = true; });
    try {
        await request('', 'PUT', drafts);
        if (version !== generation) return;
        bootstrap.Modal.getInstance(document.getElementById('botMessagesModal')).hide();
        showToast('Bot-Nachrichten gespeichert.', 'success');
    } catch (error) {
        if (generation === version) fail(error);
    } finally { controls.forEach(control => { control.disabled = false; }); }
}

registerActions({ showBotMessagesModal, saveBotMessages, previewBotMessage, editBotMessage, selectBotMessage });
