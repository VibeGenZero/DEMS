/** Project confirmed assignments without disclosing any individual roster entries. */
const { db, doc, collection, getDoc, getDocs } = require('../firebaseAdmin');
const { teamRoster } = require('../utils/eventTeams');
const { getEffectivePermissions } = require('../utils/permissions');
const { resolvedEventAccess } = require('../utils/eventAccess');
const { loadEventRegistrations, isEventVisibleTo } = require('../utils/eventUtils');

async function teamSources(user, eventId) {
    if (!user?.id) return [];
    const viewer = { ...user, permissions: await getEffectivePermissions(user) };
    const assignments = eventId
        ? [await getDoc(doc(db, 'eventTeams', eventId))]
        : (await getDocs(collection(db, 'eventTeams'))).docs;
    const sources = [];
    for (const assignment of assignments) {
        const saved = assignment.data();
        if (!saved?.revision || !Array.isArray(saved.teams)) continue;
        const id = assignment.id;
        const event = (await getDoc(doc(db, 'events', id))).data();
        if (!event) continue;
        const manage = resolvedEventAccess(viewer, event).registrations;
        if (!manage && (!isEventVisibleTo(viewer, event) || event.status !== 'active')) continue;
        const teams = [];
        if (manage) {
            const ids = new Set(teamRoster(await loadEventRegistrations(id)).map(row => row.id));
            saved.teams.forEach((team, i) => {
                if (team.members.some(key => ids.has(key))) teams.push({ id: saved.revision + '-' + i, name: team.name });
            });
        }
        sources.push({ id, title: event.title, manage, teams });
    }
    return sources;
}

module.exports = { teamSources };
