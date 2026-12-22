// Only these tasks can be delegated. The admin flag stays under isDemsAdmin's control.
const PERMISSION_KEYS = Object.freeze([
    'events.manage', 'registrations.manage', 'comments.moderate', 'news.edit',
    'site.edit', 'site.design', 'games.manage', 'insights.read'
]);

/**
 * Resolve a session user's permissions without mutating the user or role assignments.
 * @param {{id: string, roles: string[], isAdmin: boolean}} user
 * @param {Array<{discordRoleIds: string[], permissions: string[]}>} assignments
 * @returns {string[]} Known keys in catalogue order, once each.
 */
function resolvePermissions(user, assignments = []) {
    if (typeof user?.id !== 'string' || !user.id.trim()) return [];
    if (user.isAdmin === true) return [...PERMISSION_KEYS];
    if (!Array.isArray(user.roles) || !Array.isArray(assignments)) return [];

    const roles = new Set(user.roles.filter(id => typeof id === 'string' && id.trim()));
    const granted = new Set();
    for (const assignment of assignments) {
        if (!Array.isArray(assignment?.discordRoleIds) || !Array.isArray(assignment.permissions)) continue;
        if (!assignment.discordRoleIds.some(id => roles.has(id))) continue;
        for (const key of assignment.permissions) granted.add(key);
    }
    return PERMISSION_KEYS.filter(key => granted.has(key));
}

/** Re-read assignments on each check so revocations take effect within the same login. */
async function getEffectivePermissions(user) {
    if (user?.isAdmin === true || !user?.roles?.length) return resolvePermissions(user);
    const { db, doc, getDoc } = require('../firebaseAdmin');
    const snap = await getDoc(doc(db, 'permissionRoles', 'config'));
    return resolvePermissions(user, snap.data()?.roles);
}

module.exports = { PERMISSION_KEYS, resolvePermissions, getEffectivePermissions };
