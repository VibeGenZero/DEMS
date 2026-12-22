/** Administrator-managed mappings from Discord roles to the delegated task catalogue. */
const { randomUUID } = require('node:crypto');
const { db, doc, getDoc, setDoc } = require('../firebaseAdmin');
const { createKeyedLock } = require('./keyedLock');
const { PERMISSION_KEYS } = require('./permissions');

const configRef = doc(db, 'permissionRoles', 'config');
const withRoleLock = createKeyedLock();
const LABELS = {
    'events.manage': 'Events verwalten',
    'registrations.manage': 'Anmeldungen verwalten',
    'comments.moderate': 'Kommentare moderieren',
    'news.edit': 'Neuigkeiten bearbeiten',
    'site.edit': 'Website bearbeiten',
    'site.design': 'Website gestalten',
    'games.manage': 'Spiele verwalten',
    'insights.read': 'Auswertungen lesen'
};
const TEMPLATES = [
    ['Eventmanager', ['events.manage', 'registrations.manage']],
    ['Moderator', ['comments.moderate']],
    ['Redakteur', ['news.edit', 'site.edit']],
    ['Designer', ['site.design']],
    ['Spielleiter', ['games.manage']],
    ['Auswerter', ['insights.read']],
    ['Support', ['registrations.manage', 'comments.moderate']]
];

class PermissionRoleError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function validate(valid, message) {
    if (!valid) throw new PermissionRoleError(400, message);
}

function editorData({ version = 0, roles = [] }, guildRoles) {
    const adminRoleId = process.env.DISCORD_ADMIN_ROLE_ID || '';
    return {
        version,
        roles: roles.map((role, index) => ({
            id: role.id || `role-${index + 1}`,
            name: role.name || `Rolle ${index + 1}`,
            discordRoleIds: role.discordRoleIds,
            permissions: role.permissions
        })),
        permissions: PERMISSION_KEYS.map(key => ({ key, label: LABELS[key] })),
        templates: TEMPLATES.map(([name, keys]) => ({ name, permissions: [...keys], discordRoleIds: [] })),
        adminRoleId,
        discordRoles: guildRoles.filter(role => role.id !== adminRoleId && role.id !== process.env.DISCORD_GUILD_ID)
            .map(({ id, name }) => ({ id, name }))
    };
}

async function getPermissionRoles(guildRoles) {
    return editorData((await getDoc(configRef)).data() || {}, guildRoles);
}

function checkedRoles(roles, current) {
    validate(Array.isArray(roles) && roles.length <= 50, 'Es sind höchstens 50 Rollen möglich.');
    const available = new Set(current.discordRoles.map(role => role.id));
    const ids = new Set();
    const names = new Set();
    return roles.map(role => {
        const { id = randomUUID(), discordRoleIds, permissions } = role || {};
        const name = typeof role?.name === 'string' ? role.name.trim() : '';
        validate(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !ids.has(id), 'Ungültige oder doppelte Rollen-ID.');
        validate(name && name.length <= 80 && !names.has(name.toLowerCase()), 'Bitte jeder Rolle einen eigenen Namen mit höchstens 80 Zeichen geben.');
        ids.add(id);
        names.add(name.toLowerCase());
        validate(Array.isArray(permissions) && permissions.every(key => PERMISSION_KEYS.includes(key)), 'Unbekannte Berechtigung.');
        const previous = current.roles.find(item => item.id === id);
        // A missing assignment may be kept on its existing role or removed, never newly assigned.
        validate(Array.isArray(discordRoleIds) && discordRoleIds.every(value =>
            typeof value === 'string' && /^\d{17,20}$/.test(value) && value !== current.adminRoleId &&
            (available.has(value) || previous?.discordRoleIds.includes(value))),
        'Wähle vorhandene Discord-Rollen. Die Admin-Rolle bleibt separat.');
        return { id, name, discordRoleIds: [...new Set(discordRoleIds)], permissions: PERMISSION_KEYS.filter(key => permissions.includes(key)) };
    });
}

function changes(before, after) {
    const old = new Map(before.map(role => [role.id, role]));
    const next = new Map(after.map(role => [role.id, role]));
    return {
        added: [...next.keys()].filter(id => !old.has(id)),
        changed: [...old.keys()].filter(id => next.has(id) && JSON.stringify(next.get(id)) !== JSON.stringify(old.get(id))),
        removed: [...old.keys()].filter(id => !next.has(id))
    };
}

function savePermissionRoles({ version, roles }, guildRoles, by) {
    return withRoleLock('config', async () => {
        validate(Number.isSafeInteger(version) && version >= 0, 'Ungültige Versionsnummer.');
        const current = await getPermissionRoles(guildRoles);
        if (current.version !== version) {
            throw new PermissionRoleError(409, 'Die Rollen wurden inzwischen geändert. Bitte lade die aktuelle Version.');
        }
        const next = { version: version + 1, roles: checkedRoles(roles, current), updatedBy: by, updatedAt: new Date().toISOString() };
        await setDoc(configRef, next);
        return { ...editorData(next, guildRoles), audit: { version: next.version, ...changes(current.roles, next.roles) } };
    });
}

module.exports = { getPermissionRoles, savePermissionRoles, PermissionRoleError };
