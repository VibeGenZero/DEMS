/** The same coarse navigation projection is used for all staff. Action handlers
 * validate the specific permission and event again on every request. */
const { getEffectivePermissions } = require('./permissions');

const sections = {
    events: ['events.manage', 'registrations.manage', 'insights.read'],
    community: ['comments.moderate', 'news.edit'],
    website: ['site.edit', 'site.design'],
    discord: [],
    extensions: ['games.manage'],
    system: []
};

function managementAreas({ isAdmin, canOrganize, permissions = [] }) {
    const allowed = Object.keys(sections).filter(area => isAdmin === true ||
        (area === 'events' && canOrganize) || sections[area].some(key => permissions.includes(key)));
    return allowed.length ? ['overview', ...allowed] : [];
}

async function canOrganizeEvents(user, permissions) {
    if (user.isAdmin || permissions.includes('events.manage') || permissions.includes('registrations.manage')) return true;
    const { db, collection, getDocs } = require('../firebaseAdmin');
    const events = await getDocs(collection(db, 'events'));
    return events.docs.some(snapshot => {
        const { coOrganizers } = snapshot.data();
        return Array.isArray(coOrganizers) && coOrganizers.some(grant =>
            grant?.userId === user.id && (grant.edit === true || grant.registrations === true));
    });
}

async function managementAccess(user) {
    const permissions = await getEffectivePermissions(user);
    const canOrganize = await canOrganizeEvents(user, permissions);
    const access = { permissions, isAdmin: user.isAdmin === true, canOrganize };
    return { ...access, areas: managementAreas(access) };
}

module.exports = { managementAreas, managementAccess, canOrganizeEvents };
