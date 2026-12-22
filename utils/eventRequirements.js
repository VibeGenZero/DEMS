/** Compound gates are additional to the classic "any required role" setting. */
const { participationsOf } = require('./participations');
const { followingDates } = require('./eventSeries');
const { createKeyedLock } = require('./keyedLock');
const { isEventOver } = require('./eventListing');
const graphLock = createKeyedLock();
const KEYS = ['allRoles', 'anyRoles', 'attended'];
const missingRole = 'Du hast nicht die erforderliche Rolle.';
const missingAttendance = 'Eine erforderliche frühere Teilnahme mit Check-in fehlt.';

function hasRequirements(event) {
    return KEYS.some(key => event?.requirements?.[key]?.length);
}

function validShape(spec) {
    return spec && typeof spec === 'object' && !Array.isArray(spec)
        && Object.entries(spec).every(([key, list]) => KEYS.includes(key) && Array.isArray(list)
           && list.length <= 20 && list.length === new Set(list).size
           && list.every(id => typeof id === 'string' && /^[\w-]{1,128}$/.test(id)));
}

function requirementsValid(spec, events, targetIds) {
    if (!validShape(spec)) return false;
    const queue = [...(spec.attended || [])];
    const seen = new Set();
    while (queue.length) {
        const id = queue.pop();
        if (targetIds.includes(id) || !events.has(id)) return false;
        if (seen.has(id)) continue;
        seen.add(id);
        const event = events.get(id);
        if (event.status === 'cancelled' || event.status === 'draft') return false;
        queue.push(...(event.requirements?.attended || []));
    }
    return true;
}

/** All updates that introduce references run in this lock until the write completes. */
async function withVerifiedRequirements(req, res, save) {
    const spec = req.body.requirements;
    if (spec === undefined) return save();
    const invalid = () => res.status(400).json({ error: 'Prüfe Rollen und vorausgesetzte Termine. Selbstbezüge und Kreise sind nicht erlaubt.' });
    if (!validShape(spec)) return invalid();
    const roles = [...(spec.allRoles || []), ...(spec.anyRoles || [])];
    if (roles.length) {
        const guild = await require('../bot').getGuildRoles(process.env.DISCORD_GUILD_ID);
        if (!roles.every(id => guild.some(role => role.id === id && !role.managed))) return invalid();
    }
    if (!spec.attended?.length) return save();
    return graphLock('graph', async () => {
        const { db, collection, getDocs } = require('../firebaseAdmin');
        const snapshot = await getDocs(collection(db, 'events'));
        const events = new Map(snapshot.docs.map(row => [row.id, { ...row.data(), id: row.id }]));
        const id = req.params.id;
        const targets = id ? [id] : [];
        if (id && events.has(id) && req.body.applyTo === 'following') {
            targets.push(...followingDates([...events.values()], events.get(id)).map(row => row.id));
        }
        if (!requirementsValid(spec, events, targets)) return invalid();
        return save();
    });
}

function rolesAllowEntry(event, roles) {
    const required = event.accessMode === 'role-required' && Array.isArray(event.requiredRoles) ? event.requiredRoles : [];
    const { allRoles, anyRoles } = event.requirements || {};
    const has = role => Array.isArray(roles) && roles.includes(role);
    return (!required.length || required.some(has)) && (!allRoles?.length || allRoles.every(has))
        && (!anyRoles?.length || anyRoles.some(has));
}

async function eligibilityError(event, user) {
    const spec = event.requirements || {};
    const legacy = event.accessMode === 'role-required' && Array.isArray(event.requiredRoles) ? event.requiredRoles : [];
    if (legacy.length || spec.allRoles?.length || spec.anyRoles?.length) {
        let roles = user.roles;
        if (!Array.isArray(roles)) roles = (await require('../bot').fetchMemberRoleIds(user.id))?.roleIds || [];
        if (!rolesAllowEntry(event, roles)) return missingRole;
    }
    if (!spec.attended?.length) return null;
    const { db, doc, getDoc, collection, getDocs, query, where } = require('../firebaseAdmin');
    for (const id of spec.attended) {
        const prior = (await getDoc(doc(db, 'events', id))).data();
        if (!prior || !(prior.status === 'archived' || (prior.status === 'active' && isEventOver(prior)))) return missingAttendance;
        const rows = await getDocs(query(collection(db, 'registrations'), where('eventId', '==', id)));
        const entries = participationsOf(rows.docs.map(row => ({ ...row.data(), id: row.id })), user.id);
        if (!entries.some(entry => entry.status === 'accepted' && entry.checkedIn === true)) return missingAttendance;
    }
    return null;
}

module.exports = { rolesAllowEntry, eligibilityError, requirementsValid, hasRequirements, withVerifiedRequirements };
