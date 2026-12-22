/** Editors have an independent list, including drafts and scheduled posts. */
import { registerActions } from '../core/actions.js';
import { backLink, emptyState, statusChip } from '../core/components.js';
import { setLeaveGuard } from '../core/router.js';
import { escapeHtml, renderMarkdownSafe, showConfirmDialog, showToast, toggleElement } from '../core/ui.js';
import { communityRequest } from './community-api.js';
import { communityImage } from './member-card.js';
import { renderDiscordMessage } from '../admin/discord-preview.js';
import { editorialTools } from '../admin/editorial.js';

const endpoint = '/api/community/editor';
const states = { draft: 'Entwurf', scheduled: 'Geplant', published: 'Veröffentlicht', withdrawn: 'Zurückgezogen' };
const deliveryStates = { sent: 'Gesendet', withdrawn: 'Zurückgezogen', failed: 'Übertragung fehlgeschlagen', unknown: 'Versand im Kanal prüfen' };
const el = key => document.getElementById('post-' + key);
const feed = () => document.getElementById('community-feed');
let library;
let active;
let generation = 0;
let dirty = false;
let previewSequence = 0;

function deliveryStatus(post) {
    const status = post.delivery?.state;
    if (!status) return '';
    return statusChip('Discord · ' + (deliveryStates[status] || 'Status prüfen'),
        { tone: ['sent', 'withdrawn'].includes(status) ? 'info' : 'warning', icon: 'discord' });
}

export function resetPostEditor() {
    generation++;
    active = null;
    library = null;
    dirty = false;
}

function renderList() {
    const rows = library.posts.map(post => {
        const date = post.publishedAt ? new Date(post.publishedAt).toLocaleString('de-DE', {
            timeZone: library.timeZone, dateStyle: 'medium', timeStyle: 'short'
        }) : '';
        const confirmations = post.confirmationCount == null ? '' : ' · Bestätigungen ' + post.confirmationCount;
        return `<button type="button" class="btn btn-secondary post-editor-row" data-click="editCommunityPost" data-id="${escapeHtml(post.id)}">
            <strong>${escapeHtml(post.title)}</strong>
            <span>${statusChip(states[post.status], { tone: post.status === 'published' ? 'success' : 'info' })}
                ${escapeHtml(date + confirmations)} ${deliveryStatus(post)}</span></button>`;
    });
    feed().innerHTML = `<div class="community-actions">
        ${backLink('community', 'Alle Beiträge')}
        <button id="post-new" type="button" class="btn btn-primary" data-click="editCommunityPost">Neuer Beitrag</button>
    </div><div class="glass-card community-card mt-3">
        <h3 class="profile-heading">Redaktion</h3><div id="post-list" class="community-form">
            ${rows.join('') || emptyState({ icon: 'newspaper', title: 'Noch keine Beiträge' })}
        </div></div>`;
    el('new').focus();
}

export async function showPostEditor() {
    const request = ++generation;
    const data = await communityRequest(endpoint);
    if (generation !== request) return;
    library = data;
    setLeaveGuard(() => !dirty || showConfirmDialog('Ungespeicherte Eingaben verwerfen?', 'Verwerfen'));
    renderList();
}

function scheduledTime(post) {
    if (post.status !== 'scheduled') return '';
    const format = new Intl.DateTimeFormat('de-DE', { timeZone: library.timeZone, year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const parts = Object.fromEntries(format.formatToParts(new Date(post.publishedAt)).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function updateChoices() {
    toggleElement(el('schedule'), el('status').value === 'scheduled');
    toggleElement(el('roles'), el('scope').value === 'roles');
    toggleElement(el('release'), el('scope').value === 'public');
    toggleElement(el('discord'), el('scope').value === 'public');
    if (el('scope').value !== 'public') el('discordApproved').checked = false;
    previewSequence++;
    el('discord-preview').replaceChildren();
}

function editPost(button) {
    active = library.posts.find(post => post.id === button.dataset.id) || {};
    const value = key => escapeHtml(active[key] || '');
    const option = (item, label, selected) => `<option value="${escapeHtml(item)}"${item === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    const images = library.images.map(image => option(image.id, image.alt, active.imageId));
    const fixed = active.delivery?.messageId ? active.delivery.channelId : '';
    const selected = fixed || active.discordChannelId || '';
    const channels = (library.discordChannels || []).map(channel => option(channel.id, '#' + channel.name, selected));
    if (selected && !library.discordChannels?.some(channel => channel.id === selected)) {
        channels.push(option(selected, 'Gespeicherter Kanal · ' + selected, selected));
    }
    const canRetry = active.delivery?.state === 'failed' || (active.delivery?.state === 'unknown' && fixed);
    const roles = library.discordRoles.map(role => `<label class="role-choice">
        <input type="checkbox" class="form-check-input" value="${escapeHtml(role.id)}"${active.roleIds?.includes(role.id) ? ' checked' : ''}>
        <span>${escapeHtml(role.name)}</span></label>`);
    const check = (key, label) => `<label class="role-choice">
        <input type="checkbox" class="form-check-input" id="post-${key}"${active[key] ? ' checked' : ''}>
        <span>${label}</span></label>`;
    feed().innerHTML = `<div class="glass-card community-card">
        <fieldset class="community-form" id="post-fields" data-input="postDraftChanged">
            <legend class="profile-heading">${active.id ? 'Beitrag bearbeiten' : 'Neuer Beitrag'}</legend>
            <label>Titel<input id="post-title" class="form-control" value="${value('title')}" maxlength="120" required></label>
            <div class="post-columns">
                <label>Kategorie<input id="post-category" class="form-control" maxlength="48" value="${value('category')}" required></label>
                <label>Bild<select id="post-image" class="form-select"><option value="">Kein Bild</option>${images.join('')}</select></label>
            </div>
            <label>Kurzfassung<textarea class="form-control" id="post-summary" maxlength="300" rows="2">${value('summary')}</textarea></label>
            <label>Beitrag in Markdown<textarea class="form-control" id="post-markdown" maxlength="16000" rows="7">${value('markdown')}</textarea></label>
            ${editorialTools('news')}
            <div class="post-columns">
                <label>Zielgruppe<select id="post-scope" class="form-select" data-change="postDraftChanged">
                    ${option('members', 'Mitglieder', active.scope)}${option('roles', 'Ausgewählte Rollen', active.scope)}
                    ${option('public', 'Öffentliche Kurzfassung', active.scope)}</select></label>
                <label>Veröffentlichung<select id="post-status" class="form-select" data-change="postDraftChanged">
                    ${option('draft', 'Entwurf', active.status)}${option('published', 'Jetzt veröffentlichen', active.status)}
                    ${option('scheduled', 'Planen', active.status)}</select></label>
            </div>
            <p class="alert alert-info mb-0" id="post-release">Titel, Kategorie, Bild, Zeitpunkt und Kurzfassung sind auf der MiniPage öffentlich sichtbar. Der Beitrag bleibt Mitgliedern vorbehalten.</p>
            <fieldset id="post-discord" class="community-form">
                <legend class="profile-heading"><i class="bi bi-discord me-2"></i>Discord</legend>
                <label>Öffentlicher Textkanal
                    <select class="form-select" id="post-discordChannelId"${fixed ? ' disabled' : ''}>
                        <option value="">Kanal auswählen</option>${channels.join('')}
                    </select>
                </label>
                ${check('discordApproved', 'Kurzfassung bei Veröffentlichung auf Discord freigeben')}
                <p class="form-text mb-0">Die vollständige Nachricht bleibt auf der Website. Ohne Freigabe wird ein bestehender Discord-Beitrag zurückgezogen.</p>
                <button type="button" class="btn btn-secondary" data-click="previewPostDiscord"><i class="bi bi-eye me-2"></i>Discord-Vorschau</button>
                <div id="post-discord-preview" class="text-break" tabindex="-1" aria-live="polite"></div>
            </fieldset>
            ${active.delivery ? `<div class="community-actions">${deliveryStatus(active)}
                ${fixed ? `<span class="text-break" id="post-discord-id">Nachricht ${escapeHtml(active.delivery.messageId)}</span>` : ''}
                ${canRetry ? '<button type="button" class="btn btn-secondary" data-click="retryPostDiscord">Gespeicherten Stand erneut übertragen</button>' : ''}
            </div>` : ''}
            <fieldset id="post-roles"><legend class="profile-heading">Mindestens eine Rolle</legend>
                <div class="community-tags">${roles.join('') || 'Keine Rollen verfügbar.'}</div>
            </fieldset>
            <label id="post-schedule">Veröffentlichungszeit (${escapeHtml(library.timeZone)})
                <input type="datetime-local" class="form-control" id="post-time" value="${scheduledTime(active)}"></label>
            <div class="community-tags">${check('pinned', 'Anheften')}${check('requiresConfirmation', 'Lesebestätigung anfordern')}
                ${check('notify', 'Hinweis im Posteingang')}</div>
            <p class="mb-0 text-danger" id="post-error" role="alert" tabindex="-1"></p>
            <div class="community-actions">
                <button type="button" class="btn btn-primary" id="post-save" data-click="saveCommunityPost">Speichern</button>
                <button type="button" class="btn btn-secondary" id="post-preview-action" data-click="previewCommunityPost">Vorschau</button>
                <button type="button" class="btn btn-secondary" data-click="cancelCommunityPost">Abbrechen</button>
                ${['scheduled','published'].includes(active.status) ? '<button type="button" class="btn btn-outline-danger" id="post-withdraw" data-click="withdrawCommunityPost">Zurückziehen</button>' : ''}
            </div>
        </fieldset>
        <div id="post-preview" class="is-hidden" tabindex="-1"></div>
    </div>`;
    dirty = false;
    updateChoices();
    el('title').focus();
}

function collect() {
    const scope = el('scope').value;
    return {
        version: active.version, title: el('title').value, category: el('category').value, markdown: el('markdown').value,
        summary: el('summary').value, imageId: el('image').value, status: el('status').value,
        publishLocal: el('time').value, scope, pinned: el('pinned').checked, notify: el('notify').checked,
        discordApproved: scope === 'public' && el('discordApproved').checked,
        discordChannelId: scope === 'public' ? el('discordChannelId').value : '',
        requiresConfirmation: el('requiresConfirmation').checked,
        roleIds: scope === 'roles' ? [...el('roles').querySelectorAll('input:checked')].map(item => item.value) : []
    };
}

async function previewPostDiscord() {
    const sequence = ++previewSequence;
    const preview = el('discord-preview');
    const { scope, title, summary, category } = collect();
    try {
        const { content } = await communityRequest(endpoint + '/discord-preview', 'POST', { scope, title, summary, category });
        if (sequence !== previewSequence || !preview.isConnected) return;
        preview.innerHTML = renderDiscordMessage({ message: { components: [{ type: 10, content }] } }, new Date());
    } catch (error) {
        if (sequence !== previewSequence || !preview.isConnected) return;
        preview.textContent = error.status ? error.message : 'Die Vorschau konnte nicht geladen werden.';
    }
    preview.focus();
}

function preview() {
    const draft = collect();
    const image = library.images.find(item => item.id === draft.imageId);
    el('preview').innerHTML = `<article class="community-card"><h3>${escapeHtml(draft.title)}</h3>
        ${communityImage(image)}<p>${escapeHtml(draft.summary)}</p>
        <div class="post-markdown">${renderMarkdownSafe(draft.markdown, { article: true })}</div></article>`;
    toggleElement(el('preview'), true);
    el('preview').focus();
}

async function submit(withdraw, retry = false) {
    const fields = el('fields');
    if (fields.disabled) return;
    if (retry && dirty) {
        el('error').textContent = 'Speichere zuerst deine Änderungen.';
        el('error').focus();
        return;
    }
    const draft = collect();
    const version = generation;
    const path = endpoint + (active.id ? '/' + active.id : '') + (withdraw ? '/withdraw' : retry ? '/retry' : '');
    fields.disabled = true;
    try {
        const data = await communityRequest(path, active.id && !withdraw && !retry ? 'PUT' : 'POST',
            withdraw || retry ? { version: active.version } : draft);
        if (version !== generation) return;
        dirty = false;
        library.posts = [data, ...library.posts.filter(item => item.id !== data.id)];
        renderList();
        if (['unknown', 'failed'].includes(data.delivery?.state)) {
            showToast('Auf der Website gespeichert. Bitte prüfe die Übertragung zu Discord.', 'warning');
        } else {
            showToast(withdraw ? 'Beitrag zurückgezogen.' : retry ? 'Discord-Nachricht aktualisiert.' : 'Beitrag gespeichert.', 'success');
        }
    } catch (error) {
        if (version !== generation) return;
        fields.disabled = false;
        el('error').textContent = error.status ? error.message : 'Speichern fehlgeschlagen. Dein Text ist noch da.';
        el('error').focus();
    }
}

registerActions({
    editCommunityPost: editPost,
    postDraftChanged: () => { dirty = true; updateChoices(); },
    previewCommunityPost: preview,
    previewPostDiscord,
    retryPostDiscord: () => submit(false, true),
    saveCommunityPost: () => submit(false),
    withdrawCommunityPost: () => submit(true),
    cancelCommunityPost: async () => {
        if (dirty && !await showConfirmDialog('Ungespeicherte Eingaben verwerfen?', 'Verwerfen')) return;
        dirty = false;
        renderList();
    }
});
