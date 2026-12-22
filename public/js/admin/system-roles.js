/** System › Rollen: edit the draft locally until a version-checked save succeeds. */
import { registerActions } from '../core/actions.js';
import { emptyState, loadError, markFieldError, statusChip, tableSkeleton } from '../core/components.js';
import { state } from '../core/state.js';
import { escapeHtml, showConfirmDialog, showToast } from '../core/ui.js';
import { addSystemCategory, markCategoryDirty } from './system-nav.js';

addSystemCategory({ id: 'roles', label: 'Rollen', subtitle: 'Aufgaben und Rechte', icon: 'bi-person-check' }, 'discord');

const endpoint = '/api/admin/permission-roles';
const element = id => document.getElementById(id);
const preview = new Set();
let config;
let saved;
let generation = 0;

// Grants and Discord assignments are sets. Restoring a checkbox must undo its dirty mark.
const snapshot = () => JSON.stringify(config.roles.map(role => ({
    ...role, permissions: [...role.permissions].sort(), discordRoleIds: [...role.discordRoleIds].sort()
})));
const dirty = () => config && snapshot() !== saved;
const unmappedRoles = role => config.discordRoles.filter(item => !role.discordRoleIds.includes(item.id));

function renderPreview() {
    const granted = new Set();
    for (const role of config.roles) {
        if (role.discordRoleIds.some(id => preview.has(id))) {
            for (const key of role.permissions) granted.add(key);
        }
    }
    element('roles-effective').innerHTML = config.permissions
        .filter(item => granted.has(item.key))
        .map(item => statusChip(item.label, { tone: 'success', icon: 'check2' })).join('') ||
        '<span class="text-secondary">Keine zusätzlichen Rechte</span>';
}

function markChanges() {
    const changed = dirty();
    markCategoryDirty('roles', changed);
    element('roles-save').disabled = !changed;
    renderPreview();
}

function mappedRole(id, index) {
    const match = config.discordRoles.find(item => item.id === id);
    const label = match ? match.name : `Fehlt · ${id}`;
    return `<button type="button" class="btn btn-sm ${match ? 'btn-secondary' : 'btn-outline-warning'}"
        id="roles-unmap-${index}-${escapeHtml(id)}" data-click="unmapPermissionRole" data-index="${index}" data-discord="${escapeHtml(id)}"
        aria-label="Zuordnung entfernen, ${escapeHtml(label)}">${escapeHtml(label)}
        <i class="bi bi-x-lg" aria-hidden="true"></i></button>`;
}

function roleRow(role, index) {
    const options = unmappedRoles(role);
    const discord = options.map(item =>
        `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
    const rights = config.permissions.map(item => `<label class="role-choice">
        <input type="checkbox" class="form-check-input" data-change="setPermissionKey" data-index="${index}"
            value="${escapeHtml(item.key)}"${role.permissions.includes(item.key) ? ' checked' : ''}>
        <span>${escapeHtml(item.label)}</span>
    </label>`).join('');
    return `<section class="role-matrix-row" aria-labelledby="roles-label-${index}">
        <div class="role-assignment">
            <div class="system-card-head">
                <label for="roles-name-${index}" id="roles-label-${index}">Rolle ${index + 1}</label>
                <button type="button" class="btn btn-secondary btn-sm" data-click="removePermissionRole" data-index="${index}">
                    <i class="bi bi-trash" aria-hidden="true"></i> Entfernen</button>
            </div>
            <input id="roles-name-${index}" class="form-control" type="text" maxlength="80" required
                placeholder="Rollenname" data-input="renamePermissionRole" data-index="${index}" value="${escapeHtml(role.name)}">
            <div id="roles-error-${index}" class="invalid-feedback"></div>
            <label for="roles-map-${index}">Discord-Rollen</label>
            <select class="form-select" id="roles-map-${index}" data-change="mapPermissionRole" data-index="${index}"${options.length ? '' : ' disabled'}>
                <option value="">${options.length ? 'Rolle zuordnen …' : 'Keine weitere Rolle'}</option>${discord}
            </select>
            <div class="role-options">${role.discordRoleIds.map(id => mappedRole(id, index)).join('')}</div>
        </div>
        <fieldset>
            <legend class="visually-hidden">Rechte für Rolle ${index + 1}</legend>
            <div class="role-rights">${rights}</div>
        </fieldset>
    </section>`;
}

function renderEditor(focusId) {
    const { roles, discordRoles, templates, version } = config;
    const mapped = new Set(roles.flatMap(role => role.discordRoleIds));
    const choices = discordRoles.filter(role => mapped.has(role.id));
    for (const id of preview) {
        if (!choices.some(role => role.id === id)) preview.delete(id);
    }
    const checkboxes = choices.map(role => `<label class="role-choice">
        <input type="checkbox" class="form-check-input" data-change="previewDiscordRole"
            value="${escapeHtml(role.id)}"${preview.has(role.id) ? ' checked' : ''}>
        <span>${escapeHtml(role.name)}</span></label>`).join('');
    const options = templates.map((role, index) => `<option value="${index}">${escapeHtml(role.name)}</option>`).join('');
    element('roles-editor').innerHTML = `
        <div class="glass-card system-card">
            <div class="system-card-head">
                <h4 class="system-card-title">Rechtevorschau</h4>
                <button class="btn btn-sm btn-secondary" type="button" data-click="reloadPermissionRoles">
                    <i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Neu laden</button>
            </div>
            <p class="setup-hint mb-0">${checkboxes ? 'Kombiniere Discord-Rollen, um die Rechte eines Mitglieds zu prüfen.' :
                'Ordne unten eine Discord-Rolle zu, um ihre Rechte zu prüfen.'}</p>
            ${checkboxes ? `<div class="role-options">${checkboxes}</div>` : ''}
            <div id="roles-effective" class="role-options" aria-live="polite"></div>
        </div>
        <div class="glass-card system-card">
            <div class="system-card-head"><h4 class="system-card-title">Rechte-Matrix</h4>${statusChip('Version ' + version)}</div>
            ${!discordRoles.length ? '<p class="alert alert-warning mb-0">Keine Discord-Rollen verfügbar. Prüfe die Bot-Verbindung und lade die Rollen neu.</p>' : ''}
            <div class="role-controls">
                <label class="visually-hidden" for="roles-template">Rollenvorlage</label>
                <select class="form-select" id="roles-template"><option value="">Eigene Rolle</option>${options}</select>
                <button type="button" class="btn btn-secondary" data-click="addPermissionRole"${roles.length >= 50 ? ' disabled' : ''}>
                    <i class="bi bi-plus-lg" aria-hidden="true"></i> Rolle hinzufügen</button>
            </div>
            ${roles.length ? roles.map(roleRow).join('') : emptyState({ icon: 'person-check', title: 'Noch keine Rollen',
                text: 'Wähle eine Vorlage oder erstelle eine eigene Rolle.' })}
            <div class="setup-actions">
                <button class="btn btn-primary" type="button" id="roles-save" data-click="savePermissionRoles">
                    <i class="bi bi-check-lg" aria-hidden="true"></i> Rollen speichern</button>
            </div>
        </div>`;
    markChanges();
    if (focusId) element(focusId)?.focus();
}

export function resetPermissionRoles() {
    generation++;
    config = null;
    preview.clear();
    element('roles-editor').innerHTML = '';
    element('roles-editor').disabled = false;
}

export async function loadPermissionRoles() {
    if (config) return;
    const request = ++generation;
    const root = element('roles-editor');
    root.innerHTML = tableSkeleton({ label: 'Rollen werden geladen …', rows: 2, columns: 2 });
    try {
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (request !== generation) return;
        config = data;
        saved = snapshot();
        renderEditor();
    } catch {
        if (request !== generation) return;
        config = null;
        root.innerHTML = loadError({ title: 'Rollen konnten nicht geladen werden.',
            action: '<button class="btn btn-secondary" type="button" data-click="reloadPermissionRoles">Erneut versuchen</button>' });
    }
}

function validNames() {
    const names = new Set();
    let first;
    config.roles.forEach(({ name }, index) => {
        const input = element('roles-name-' + index);
        const error = 'roles-error-' + index;
        const key = name.trim().toLowerCase();
        const message = !key ? 'Gib der Rolle einen Namen.' : names.has(key) ? 'Dieser Name ist bereits vergeben.' : '';
        names.add(key);
        element(error).textContent = message;
        markFieldError(input, error, !!message);
        if (message && !first) first = input;
    });
    first?.focus();
    return !first;
}

async function savePermissionRoles() {
    const root = element('roles-editor');
    if (root.disabled || !dirty() || !validNames()) return;
    const request = generation;
    root.disabled = true;
    try {
        const res = await fetch(endpoint, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
            body: JSON.stringify({ version: config.version, roles: config.roles })
        });
        const data = await res.json();
        if (request !== generation) return;
        if (!res.ok) return showToast(data.error || 'Rollen konnten nicht gespeichert werden.', 'danger');
        config = data;
        saved = snapshot();
        renderEditor();
        showToast('Rollen gespeichert. Die Rechte gelten ab der nächsten Anfrage.', 'success');
    } catch {
        if (request === generation) showToast('Rollen konnten nicht gespeichert werden.', 'danger');
    } finally {
        if (request === generation) root.disabled = false;
    }
}

registerActions({
    savePermissionRoles,
    reloadPermissionRoles: async () => {
        if (dirty() && !await showConfirmDialog('Ungespeicherte Rollenänderungen verwerfen?', 'Verwerfen')) return;
        resetPermissionRoles();
        markCategoryDirty('roles', false);
        await loadPermissionRoles();
    },
    addPermissionRole: () => {
        const choice = element('roles-template').value;
        const template = config.templates[choice];
        const index = config.roles.length;
        config.roles.push({ name: template?.name || '', permissions: [...(template?.permissions || [])], discordRoleIds: [] });
        renderEditor('roles-name-' + index);
    },
    removePermissionRole: el => {
        const index = Number(el.dataset.index);
        config.roles.splice(index, 1);
        const next = Math.min(index, config.roles.length - 1);
        renderEditor(next < 0 ? 'roles-template' : 'roles-name-' + next);
    },
    renamePermissionRole: el => {
        config.roles[el.dataset.index].name = el.value;
        markFieldError(el, 'roles-error-' + el.dataset.index, false);
        markChanges();
    },
    mapPermissionRole: el => {
        if (!el.value) return;
        const role = config.roles[el.dataset.index];
        role.discordRoleIds.push(el.value);
        preview.add(el.value);
        // The select becomes disabled once every available role is assigned.
        renderEditor(unmappedRoles(role).length ? el.id : `roles-unmap-${el.dataset.index}-${el.value}`);
    },
    unmapPermissionRole: el => {
        const role = config.roles[el.dataset.index];
        role.discordRoleIds = role.discordRoleIds.filter(id => id !== el.dataset.discord);
        renderEditor('roles-map-' + el.dataset.index);
    },
    setPermissionKey: el => {
        const role = config.roles[el.dataset.index];
        if (el.checked) role.permissions.push(el.value);
        else role.permissions = role.permissions.filter(key => key !== el.value);
        markChanges();
    },
    previewDiscordRole: el => {
        if (el.checked) preview.add(el.value);
        else preview.delete(el.value);
        renderPreview();
    }
});
