/** Per-event grants never imply Discord roles, admin access or access to another date. */
const { getEffectivePermissions } = require('./permissions');

const RIGHTS = { edit: 'events.manage', registrations: 'registrations.manage' };

function canManageEvent(user, event, right) {
    if (!user?.id || !event || !Object.hasOwn(RIGHTS, right)) return false;
    if (user.isAdmin === true || user.permissions?.includes(RIGHTS[right])) return true;
    return Array.isArray(event.coOrganizers) && event.coOrganizers.some(grant =>
        grant?.userId === user.id && grant[right] === true);
}

function resolvedEventAccess(user, event) {
    return {
        edit: canManageEvent(user, event, 'edit'),
        registrations: canManageEvent(user, event, 'registrations'),
        assign: user?.isAdmin === true,
        publish: user?.isAdmin === true || Boolean(user?.permissions?.includes('events.manage'))
    };
}

async function eventAccess(user, event) {
    return resolvedEventAccess({ ...user, permissions: await getEffectivePermissions(user) }, event);
}

async function organizerNames(event) {
    const { db, doc, getDoc } = require('../firebaseAdmin');
    const names = [];
    for (const grant of event.coOrganizers || []) {
        const member = (await getDoc(doc(db, 'users', grant.userId))).data();
        names.push(member?.displayName || member?.username || 'Co-Organisation');
    }
    return names;
}

/** Never store unverified IDs or caller-supplied names and never silently grant an extra right. */
async function validateOrganizers(req, res, next) {
    try {
        const grants = req.body.coOrganizers;
        if (grants === undefined) return next();
        if (!Array.isArray(grants) || grants.length > 20) return res.status(400).json({ error: 'Wähle höchstens 20 Co-Organisatoren.' });
        const seen = new Set();
        for (const grant of grants) {
            if (typeof grant?.userId !== 'string' || !/^\d{17,20}$/.test(grant.userId) || seen.has(grant.userId)
                || typeof grant.edit !== 'boolean' || typeof grant.registrations !== 'boolean' || !(grant.edit || grant.registrations)
                || Object.keys(grant).some(key => !['userId', 'edit', 'registrations'].includes(key))) {
                return res.status(400).json({ error: 'Prüfe die ausgewählten Mitglieder und ihre Rechte.' });
            }
            seen.add(grant.userId);
            const member = await require('../bot').fetchGuildMember(grant.userId);
            if (member === null) return res.status(503).json({ error: 'Die Mitgliedschaft konnte nicht geprüft werden.' });
            if (!member) return res.status(400).json({ error: 'Dieses Mitglied gehört nicht zum Server.' });
        }
        next();
    } catch (error) {
        console.error('Event organizer validation failed:', error);
        res.status(500).json({ error: 'Die Co-Organisatoren konnten nicht geprüft werden.' });
    }
}

module.exports = { eventAccess, canManageEvent, resolvedEventAccess, organizerNames, validateOrganizers };
