/** The same server projection powers the preview and the directory. */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { escapeHtml, showToast, toggleElement } from '../core/ui.js';
import { communityRequest } from './community-api.js';
import { renderMemberCard } from './member-card.js';

const endpoint = '/api/user/profile';
const el = id => document.getElementById('community-' + id);
const lists = { games: 'Spiele', interests: 'Interessen', platforms: 'Plattformen' };
let owner;
let epoch = 0;

export function renderProfileEditor(data, badges, banners) {
    function row(key, label, content) {
        const shared = data.visibility[key] === 'members';
        return `<div class="community-row">
            <div>${content}</div>
            <select class="form-select" id="community-share-${key}" aria-label="Sichtbarkeit für ${label}">
                <option value="private">Privat</option><option value="members"${shared ? ' selected' : ''}>Mitglieder</option>
                <option value="contacts"${data.visibility[key] === 'contacts' ? ' selected' : ''}>Nur Kontakte</option>
            </select>
        </div>`;
    }
    const fields = Object.entries(lists).map(([key, label]) => row(key, label,
        `<label for="community-${key}">${label}</label>
        <input type="text" class="form-control" id="community-${key}" value="${escapeHtml((data[key] || []).join(', '))}" placeholder="Mit Komma trennen" aria-describedby="community-limits">`));
    const badgeOptions = badges.filter(item => item.unlocked).map(item =>
        `<label class="role-choice"><input type="checkbox" class="form-check-input" name="sharedBadge" value="${escapeHtml(item.id)}"${data.badgeIds?.includes(item.id) ? ' checked' : ''}>
        <span>${escapeHtml(item.name)}</span></label>`);
    const bannerOptions = banners.map(item => `<option value="${escapeHtml(item.id)}"${item.id === data.bannerId ? ' selected' : ''}>${escapeHtml(item.alt)}</option>`);
    return `<fieldset id="community-fields" class="community-form">
        <legend class="profile-heading">Community-Profil</legend>
        <p class="text-secondary mb-0">Du entscheidest für jedes Feld, was Mitglieder sehen. Deine Statistik und dein Verlauf bleiben privat.</p>
        ${row('description', 'Beschreibung', `<label for="community-description">Beschreibung</label>
            <textarea id="community-description" class="form-control" rows="3" maxlength="600" placeholder="Was spielst du gerne?">${escapeHtml(data.description || '')}</textarea>`)}
        <small id="community-limits" class="text-secondary">Für Spiele, Interessen und Plattformen jeweils bis zu 20 Einträge mit je 48 Zeichen. Trenne sie mit Kommas.</small>
        ${fields.join('')}
        ${row('playTimes', 'Spielzeiten', `<label for="community-playTimes">Spielzeiten</label>
            <input id="community-playTimes" class="form-control" maxlength="180" value="${escapeHtml(data.playTimes || '')}" placeholder="z. B. freitags ab 19 Uhr">`)}
        ${row('banner', 'Profilbanner', `<label for="community-banner">Profilbanner</label>
            <select id="community-banner" class="form-select"><option value="">Kein Banner</option>${bannerOptions.join('')}</select>
            ${banners.length ? '' : '<small class="text-secondary">Noch keine Banner freigegeben.</small>'}`)}
        ${row('badges', 'Badges', `<fieldset><legend class="profile-heading">Badges</legend>
            ${badgeOptions.length ? `<p class="small text-secondary">Wähle bis zu sechs Badges.</p><div class="community-tags">${badgeOptions.join('')}</div>` : 'Noch keine Badges verdient.'}</fieldset>`)}
        ${data.gamertags == null ? '' : row('gamertags', 'Gamertags', `<strong>Gamertags</strong>
            <p class="mb-0">${escapeHtml(data.gamertags || 'Keine Gamertags freigegeben.')}</p>
            <a href="#p/spielesuche">In der Spielersuche verwalten</a>`)}
        ${row('commonEvents', 'gemeinsame Events', '<strong>Gemeinsame Events</strong><p class="text-secondary mb-0">Nur bei beidseitiger Freigabe und sichtbarer Anmeldung.</p>')}
        ${data.directoryEnabled || data.directory ? `<label class="role-choice"><input id="community-directory" class="form-check-input" type="checkbox"${data.directory ? ' checked' : ''}>
            <span>Mein Profil im Mitgliederverzeichnis zeigen</span></label>
            <label class="role-choice"><input id="community-contacts" class="form-check-input" type="checkbox"${data.acceptContacts ? ' checked' : ''}>
            <span>Kontakte im Verzeichnis zulassen. Beim Deaktivieren oder Austritt enden alle Kontakte.</span></label>` :
            '<p class="text-secondary mb-0">Das Mitgliederverzeichnis ist deaktiviert.</p>'}
        <div class="community-actions">
            <button type="button" class="btn btn-primary" id="community-save" data-click="saveCommunityProfile">Speichern</button>
            <button type="button" class="btn btn-secondary" id="community-preview-action" data-click="previewCommunityProfile">Mitgliederansicht</button>
            <button type="button" class="btn btn-secondary" data-click="closeCommunityEditor">Abbrechen</button>
        </div>
    </fieldset>
    <div tabindex="-1" id="community-preview" class="is-hidden" aria-live="polite"></div>`;
}

export function prepareCommunityEditor(data) {
    owner = data?.community ? { data: data.community, id: state.currentUser?.id, badges: data.badges || [] } : null;
    closeEditor(false);
    el('edit').disabled = !owner;
}

function closeEditor(focus = true) {
    epoch++;
    el('edit').setAttribute('aria-expanded', 'false');
    el('edit').disabled = !owner;
    el('editor').innerHTML = '';
    toggleElement(el('editor'), false);
    if (focus) el('edit').focus();
}

async function openEditor() {
    if (!owner || owner.id !== state.currentUser?.id) return;
    if (el('description')) return el('description').focus();
    const version = ++epoch;
    el('edit').disabled = true;
    try {
        const banners = await communityRequest(endpoint + '/banners');
        if (epoch !== version || owner.id !== state.currentUser?.id) return;
        el('editor').innerHTML = renderProfileEditor(owner.data, owner.badges, banners);
        toggleElement(el('editor'), true);
        el('edit').setAttribute('aria-expanded', 'true');
        el('description').focus();
    } catch {
        if (epoch === version) showToast('Das Profil konnte nicht geöffnet werden.', 'danger');
    } finally {
        if (epoch === version) el('edit').disabled = false;
    }
}

function collect() {
    const input = {
        description: el('description').value, playTimes: el('playTimes').value, bannerId: el('banner').value,
        badgeIds: [...el('fields').querySelectorAll('input[name="sharedBadge"]:checked')].map(item => item.value),
        visibility: {}
    };
    if (el('directory')) input.directory = el('directory').checked;
    if (el('contacts')) input.acceptContacts = el('contacts').checked;
    for (const key of Object.keys(lists)) input[key] = el(key).value.split(',').map(item => item.trim()).filter(Boolean);
    for (const key of Object.keys(owner.data.visibility)) {
        const choice = el('share-' + key);
        if (choice) input.visibility[key] = choice.value;
    }
    return input;
}

async function submitProfile(preview) {
    if (!owner || owner.id !== state.currentUser?.id || el('fields').disabled) return;
    const version = epoch;
    const fields = el('fields');
    fields.disabled = true;
    try {
        const data = await communityRequest(preview ? endpoint + '/preview' : endpoint, preview ? 'POST' : 'PUT', collect());
        if (epoch !== version || owner.id !== state.currentUser?.id) return;
        if (preview) {
            el('preview').innerHTML = '<h3 class="profile-heading">Mitgliederansicht</h3>' + renderMemberCard(data);
            toggleElement(el('preview'), true);
            el('preview').focus();
        } else {
            owner.data = data;
            closeEditor();
            showToast('Profil gespeichert.', 'success');
        }
    } catch (error) {
        if (epoch === version) {
            showToast(error.status ? error.message : 'Das Profil konnte nicht verarbeitet werden.', 'danger');
            fields.disabled = false;
            el(preview ? 'preview-action' : 'save').focus();
        }
    } finally {
        fields.disabled = false;
    }
}

registerActions({
    openCommunityEditor: openEditor,
    closeCommunityEditor: () => closeEditor(),
    saveCommunityProfile: () => submitProfile(false),
    previewCommunityProfile: () => submitProfile(true)
});
