/** The opt-in directory has no dependency on the administrator member table. */
import { registerActions } from '../core/actions.js';
import { backLink, emptyState } from '../core/components.js';
import { onRouteLeave } from '../core/router.js';
import { state } from '../core/state.js';
import { escapeHtml, showToast } from '../core/ui.js';
import { communityRequest } from './community-api.js';
import { renderMemberCard } from './member-card.js';

const endpoint = '/api/user/directory';
const el = id => document.getElementById('directory-' + id);
const back = backLink('directory', 'Zum Verzeichnis');
const identity = () => JSON.stringify([state.currentUser?.id, state.currentUser?.isAdmin, state.currentUser?.roles, state.currentUser?.permissions]);
let request = 0;

export function clearDirectory() {
    request++;
    if (el('results')) el('results').innerHTML = '';
    el('root').innerHTML = '';
}

export function renderContactControls(item, publicId) {
    if (!item) return '';
    const buttons = {
        available: [['request', 'Kontakt anfragen']],
        incoming: [['accept', 'Annehmen'], ['decline', 'Ablehnen']],
        outgoing: [['cancel', 'Zurückziehen']],
        confirmed: [['remove', 'Entfernen']]
    };
    return `<div class="community-actions">${buttons[item.state].map(([action, label]) => `<button type="button"
        class="btn btn-secondary" data-click="changeContact" data-action="${action}" data-contact="${escapeHtml(item.id || '')}"
        data-profile="${escapeHtml(publicId || '')}">${label}</button>`).join('')}</div>`;
}

function contactList(data) {
    if (!data.acceptContacts) return '<p class="text-secondary mt-3">Unter „Profil bearbeiten“ kannst du Kontakte zulassen.</p>';
    const names = { confirmed: 'Kontakt', outgoing: 'Angefragt', incoming: 'Anfrage' };
    const rows = data.contacts.map(item => `<div class="community-actions">
        <a href="#directory/${escapeHtml(item.publicId)}">${escapeHtml(item.displayName)}</a>
        <span class="text-secondary">${names[item.state]}</span>
        ${renderContactControls(item)}
    </div>`).join('');
    return `<section class="glass-card community-card mt-3" id="directory-contacts">
        <h3 class="profile-heading">Kontakte und Anfragen</h3>${rows || 'Noch keine Kontakte.'}</section>`;
}

function controls(data) {
    const admin = state.currentUser.isAdmin ? `<button type="button" class="btn btn-secondary" data-click="setDirectoryEnabled"
        data-enabled="${!data.enabled}">Verzeichnis ${data.enabled ? 'deaktivieren' : 'aktivieren'}</button>` : '';
    const membership = data.joined ? '<button type="button" class="btn btn-secondary" data-click="leaveDirectory">Verzeichnis verlassen</button>'
        : data.enabled ? '<a href="#profile" class="btn btn-secondary">Im Profil teilnehmen</a>' : '';
    if (!data.enabled) return `<div class="community-actions">${admin}${membership}</div>
        ${emptyState({ icon: 'people', title: 'Verzeichnis deaktiviert', text: 'Auf diesem Server werden derzeit keine Profile angezeigt.' })}`;
    return `<div class="community-actions">${membership}${admin}</div>
        ${contactList(data)}
        <div class="glass-card community-card mt-3">
            <div class="directory-filters" role="search">
                <label>Name, Spiel oder Interesse<input type="search" class="form-control" maxlength="80" id="directory-query"></label>
                <label>Interesse<input type="search" class="form-control" maxlength="80" id="directory-interest"></label>
                <label>Plattform<input type="search" class="form-control" maxlength="80" id="directory-platform"></label>
                <button type="button" class="btn btn-primary" id="directory-search" data-click="filterDirectory">Suchen</button>
            </div>
        </div><div class="mt-3" id="directory-results" tabindex="-1" aria-live="polite"></div>`;
}

function renderResults(data) {
    const cards = data.members.map(item => `<div class="directory-item">
        ${renderMemberCard(item)}
        <a class="btn btn-secondary" href="#directory/${escapeHtml(item.publicId)}"
            aria-label="Profil von ${escapeHtml(item.displayName)} ansehen">Profil ansehen</a></div>`);
    const pages = [];
    if (data.page > 1) pages.push(`<button type="button" class="btn btn-secondary" data-click="filterDirectory" data-page="${data.page - 1}">Zurück</button>`);
    if (data.hasMore) pages.push(`<button type="button" class="btn btn-secondary" data-click="filterDirectory" data-page="${data.page + 1}">Weiter</button>`);
    el('results').innerHTML = cards.length ? `<div class="directory-grid">${cards.join('')}</div>
        <div class="community-actions mt-3">${pages.join('')}</div>` :
        emptyState({ icon: 'people', title: 'Keine Treffer', text: 'Nur freigegebene Angaben von Mitgliedern sind durchsuchbar.' });
}

function detail(data) {
    const links = (data.commonEvents || []).map(event => `<li><a href="#event/${escapeHtml(event.id)}">${escapeHtml(event.title)}</a></li>`);
    return `${back}<div class="directory-detail mt-3">
        ${renderMemberCard(data)}
        ${renderContactControls(data.contact, data.publicId)}
        ${links.length ? `<section class="glass-card community-card"><h3 class="profile-heading">Gemeinsame Events</h3>
            <ul class="mb-0">${links.join('')}</ul></section>` : ''}
    </div>`;
}

async function load(url, kind) {
    const current = ++request;
    const viewer = identity();
    const result = kind === 'search' ? el('results') : el('root');
    result.innerHTML = '<p role="status">Profile werden geladen …</p>';
    try {
        const data = await communityRequest(url);
        if (request !== current || viewer !== identity()) return;
        if (kind === 'detail') {
            el('root').innerHTML = detail(data);
            el('title').focus();
        } else {
            if (kind !== 'search' || !data.enabled) el('root').innerHTML = controls(data);
            if (data.enabled) renderResults(data);
            if (kind === 'search') el('results')?.focus();
            else (el('query') || el('title')).focus();
        }
    } catch (error) {
        if (request !== current || viewer !== identity()) return;
        result.innerHTML = emptyState({ icon: 'people', title: error.status === 404 ? 'Profil nicht gefunden' : 'Laden fehlgeschlagen',
            action: kind === 'detail' ? back : '<button type="button" class="btn btn-secondary" data-click="reloadDirectory">Erneut versuchen</button>' });
    }
}

export function showDirectory(publicId) {
    clearDirectory();
    if (!state.currentUser) return;
    el('section').style.display = 'block';
    onRouteLeave(clearDirectory);
    return publicId ? load(endpoint + '/' + encodeURIComponent(publicId), 'detail') : load(endpoint, 'list');
}

async function changeDirectory(el, url, data, method = 'PUT', profile) {
    const current = request;
    el.disabled = true;
    try {
        await communityRequest(url, method, data);
        if (request === current) await showDirectory(profile);
    } catch (error) {
        if (request === current) showToast(error.status ? error.message : 'Änderung fehlgeschlagen.', 'danger');
    } finally {
        el.disabled = false;
    }
}

registerActions({
    changeContact: button => {
        const { action, contact, profile } = button.dataset;
        const url = '/api/user/contacts';
        return action === 'request' ? changeDirectory(button, url, { publicId: profile }, 'POST', profile)
            : changeDirectory(button, url + '/' + contact, { action }, 'PUT', profile);
    },
    setDirectoryEnabled: button => changeDirectory(button, '/api/admin/directory', { enabled: button.dataset.enabled === 'true' }),
    leaveDirectory: button => changeDirectory(button, '/api/user/profile', { directory: false }),
    reloadDirectory: () => showDirectory(),
    filterDirectory: button => {
        const params = new URLSearchParams({ q: el('query').value, interest: el('interest').value,
            platform: el('platform').value, page: button.dataset.page || '1' });
        return load(endpoint + '?' + params, 'search');
    }
});
