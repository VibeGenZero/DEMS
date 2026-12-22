/** Invites and member-only group pages. Event registration remains an individual decision. */
import { registerActions } from '../core/actions.js';
import { backLink, emptyState, statusChip } from '../core/components.js';
import { navigateTo, onRouteLeave } from '../core/router.js';
import { state } from '../core/state.js';
import { escapeHtml, showConfirmDialog, showToast } from '../core/ui.js';
import { communityRequest } from './community-api.js';
import { communityImage } from './member-card.js';

const endpoint = '/api/user/groups';
const el = id => document.getElementById('group-' + id);
const root = () => document.getElementById('groups-root');
let generation = 0;
let active;

export function clearGroups() {
    generation++;
    active = null;
    root().innerHTML = '';
}

function decision(item, action, label) {
    return `<button type="button" class="btn btn-secondary" data-click="groupDecision" data-id="${escapeHtml(item.id)}"
        data-action="${action}">${label}</button>`;
}

function overview(data) {
    const groups = data.joined.map(item => `<a class="glass-card community-card" href="#groups/${escapeHtml(item.id)}">
        <strong>${escapeHtml(item.name)}</strong>${statusChip(item.leader ? 'Leitung' : 'Mitglied')}</a>`);
    const invites = data.invites.map(item => `<div class="glass-card community-card">
        <strong>${escapeHtml(item.name)}</strong><span>Einladung von ${escapeHtml(item.from)}</span>
        <div class="community-actions">${decision(item, 'accept', 'Annehmen')}${decision(item, 'decline', 'Ablehnen')}</div></div>`);
    return `<div class="community-form">
        <div><button type="button" class="btn btn-primary" id="group-new" data-click="editCommunityGroup">Gruppe erstellen</button></div>
        ${invites.length ? '<h3 class="profile-heading">Einladungen</h3>' + invites.join('') : ''}
        <div class="directory-grid">${groups.join('') || emptyState({ icon: 'people', title: 'Noch keine Gruppen',
            text: 'Erstelle eine Gruppe oder nimm eine Einladung an.' })}</div>
    </div>`;
}

export function renderGroupInvitations(events) {
    if (!events.length) return '';
    const links = events.map(event => `<li><a href="#event/${escapeHtml(event.id)}">${escapeHtml(event.title)}</a>
        ${event.status === 'waitlist' ? statusChip('Warteliste', { tone: 'warning' }) : ''}</li>`);
    return `<section class="glass-card community-card"><h3 class="profile-heading">Event-Einladungen</h3>
        <p>Öffne das Event, um dich selbst anzumelden. Die Einladung reserviert keinen Platz.</p>
        <ul class="mb-0">${links.join('')}</ul></section>`;
}

function leaderSettings(group) {
    const contacts = group.contacts.map(item => `<option value="${escapeHtml(item.publicId)}">${escapeHtml(item.displayName)}</option>`);
    const pending = group.invites.map(item => `<div class="community-actions">${escapeHtml(item.displayName)}
        ${decision(item, 'cancel', 'Einladung zurückziehen')}</div>`);
    const events = group.eventOptions.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.title)}</option>`);
    return `<section class="glass-card community-card">
        <h3 class="profile-heading">Einladungen</h3>
        ${contacts.length ? `<label>Bestätigter Kontakt<select class="form-select" id="group-contact">${contacts.join('')}</select></label>
            <div><button type="button" class="btn btn-primary" id="group-invite" data-click="inviteGroupContact">Einladen</button></div>`
            : '<a href="#directory">Kontakte im Verzeichnis finden</a>'}
        ${pending.join('')}
        ${events.length ? `<label>Event auswählen<select class="form-select" id="group-event">${events.join('')}</select></label>
            <p class="text-secondary mb-0">Jedes Mitglied entscheidet selbst. Eine Einladung reserviert keinen Platz.</p>
            <div><button type="button" class="btn btn-secondary" data-click="inviteGroupEvent">Zum Event einladen</button></div>`
            : '<p class="text-secondary mb-0">Keine weiteren offenen Events.</p>'}
    </section>`;
}

function groupPage(group) {
    const rows = group.members.map(item => `<li class="community-actions">
        <span>${escapeHtml(item.displayName)}</span>${item.leader ? statusChip('Leitung', { tone: 'accent' }) :
            group.leader ? decision(item, 'transfer', 'Leitung übergeben') : ''}
    </li>`);
    return `<div class="community-form"><div class="community-actions">
            ${backLink('groups', 'Meine Gruppen')}
            ${group.leader ? '<button type="button" class="btn btn-secondary" data-click="editCommunityGroup">Gruppe bearbeiten</button>' : ''}
        </div>
        <article class="glass-card community-card">
            ${communityImage(group.banner)}
            <h3 id="group-title" tabindex="-1">${escapeHtml(group.name)}</h3>
            <p class="community-intro">${escapeHtml(group.description)}</p>
            <ul class="list-unstyled community-form mb-0">${rows.join('')}</ul>
            <div>${!group.leader ? decision(group, 'leave', 'Gruppe verlassen') :
                group.members.length === 1 ? decision(group, 'dissolve', 'Gruppe auflösen') : ''}</div>
        </article>${renderGroupInvitations(group.events)}
        ${group.leader ? leaderSettings(group) : ''}
    </div>`;
}

export async function showGroups(id) {
    clearGroups();
    if (!state.currentUser) return;
    const token = generation;
    const userId = state.currentUser.id;
    document.getElementById('groups-section').style.display = 'block';
    onRouteLeave(clearGroups);
    root().innerHTML = '<p role="status">Gruppen werden geladen …</p>';
    try {
        const data = await communityRequest(endpoint + (id ? '/' + encodeURIComponent(id) : ''));
        if (generation !== token || state.currentUser?.id !== userId) return;
        active = id ? data : null;
        root().innerHTML = id ? groupPage(data) : overview(data);
        el(id ? 'title' : 'new').focus();
    } catch (error) {
        if (generation === token) root().innerHTML = emptyState({
            icon: 'people', title: error.status === 404 ? 'Gruppe nicht verfügbar' : 'Fehler beim Laden',
            action: '<button type="button" class="btn btn-secondary" data-click="reloadGroups">Meine Gruppen</button>'
        });
    }
}

async function edit() {
    const current = generation;
    try {
        const banners = await communityRequest('/api/user/profile/banners');
        if (current !== generation) return;
        root().innerHTML = `<div class="glass-card community-card">
            <label>Gruppenname<input class="form-control" id="group-name" required maxlength="80" value="${escapeHtml(active?.name || '')}"></label>
            <label>Beschreibung<textarea class="form-control" id="group-description" maxlength="600" rows="4">${escapeHtml(active?.description || '')}</textarea></label>
            <label>Banner<select id="group-banner" class="form-select"><option value="">Kein Banner</option>
                ${banners.map(item => `<option value="${escapeHtml(item.id)}"${item.id === active?.banner?.id ? ' selected' : ''}>${escapeHtml(item.alt)}</option>`).join('')}
            </select></label>
            <div class="community-actions"><button type="button" id="group-save" class="btn btn-primary" data-click="saveCommunityGroup">Speichern</button>
                <button type="button" class="btn btn-secondary" data-click="cancelCommunityGroup">Abbrechen</button></div>
        </div>`;
        el('name').focus();
    } catch {
        if (current === generation) showToast('Die Banner konnten nicht geladen werden.', 'danger');
    }
}

async function update(button, id, type, body) {
    if (button.disabled) return;
    const current = generation;
    button.disabled = true;
    try {
        const path = endpoint + (id ? '/' + id : '') + (type ? '/' + type : '');
        const result = await communityRequest(path, !type && id ? 'PUT' : 'POST', body);
        if (current !== generation) return;
        if (type === 'events') showToast('Einladungen verschickt.', 'success');
        if (body.action === 'accept' || !id) navigateTo('groups/' + (id || result.id));
        else if (['leave', 'dissolve'].includes(body.action)) navigateTo('groups');
        else await showGroups(active?.id);
    } catch (error) {
        if (current !== generation) return;
        if (error.status === 404) await showGroups(id);
        showToast(error.status ? error.message : 'Änderung fehlgeschlagen.', 'danger');
    } finally {
        button.disabled = false;
    }
}

registerActions({
    reloadGroups: () => navigateTo('groups'),
    editCommunityGroup: edit,
    cancelCommunityGroup: () => showGroups(active?.id),
    saveCommunityGroup: button => update(button, active?.id, '', {
        name: el('name').value, description: el('description').value, bannerId: el('banner').value
    }),
    groupDecision: async button => {
        const { id, action } = button.dataset;
        if (action === 'dissolve' && !await showConfirmDialog('Diese Gruppe auflösen?', 'Auflösen')) return;
        if (action === 'transfer' && !await showConfirmDialog('Leitung übergeben und offene Einladungen zurückziehen?', 'Übergeben')) return;
        await update(button, active?.id || id, 'membership', { action, memberId: id });
    },
    inviteGroupContact: button => update(button, active.id, 'membership', { action: 'invite', publicId: el('contact').value }),
    inviteGroupEvent: button => update(button, active.id, 'events', { eventId: el('event').value })
});
