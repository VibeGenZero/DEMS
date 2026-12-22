/** Only search the member-facing projection. Never read or sort on private games. */
const { db, doc, getDoc, getDocs, collection, query, where } = require('../firebaseAdmin');
const { isEventVisibleTo } = require('./eventUtils');
const { isHiddenEvent } = require('./eventListing');
const { eligibilityError } = require('./eventRequirements');
const { listContacts, relationship } = require('./communityContacts');
const {
    ProfileError, profileFields, memberFields, memberCard, findListedProfile, readProfile, directoryEnabled, visible: shares
} = require('./communityProfile');

const pageSize = 24;
const normal = value => String(value || '').trim().toLocaleLowerCase('de');
const matches = (values = [], term) => values.some(value => normal(value).includes(term));

function filterMembers(members, options) {
    const { q, interest, platform, page = '1' } = options;
    if ([q, interest, platform].some(value => value != null && (typeof value !== 'string' || value.length > 80)) ||
        typeof page !== 'string' || !/^[1-9]\d{0,6}$/.test(page)) {
        throw new ProfileError(400, 'Ungültige Suchanfrage.');
    }
    const term = normal(q);
    const found = members.filter(item => (!term || matches([item.displayName, ...(item.games || []), ...(item.interests || [])], term)) &&
        (!interest || matches(item.interests, normal(interest))) && (!platform || matches(item.platforms, normal(platform))));
    found.sort((a, b) => a.displayName.localeCompare(b.displayName, 'de') || a.publicId.localeCompare(b.publicId));
    const offset = (Number(page) - 1) * pageSize;
    return { members: found.slice(offset, offset + pageSize), page: Number(page), hasMore: found.length > offset + pageSize };
}

async function listDirectory(viewerId, options) {
    const enabled = await directoryEnabled();
    const me = await readProfile(viewerId);
    const visible = [];
    if (enabled) {
        const snap = await getDocs(query(collection(db, 'memberProfiles'), where('directory', '==', true)));
        const entries = snap.docs.filter(ref => ref.id !== viewerId && ref.data().publicId);
        for (let start = 0; start < entries.length; start += 30) {
            const profiles = new Map(entries.slice(start, start + 30).map(ref => [ref.id, profileFields(ref.data())]));
            const users = await getDocs(query(collection(db, 'users'), where('id', 'in', [...profiles.keys()])));
            for (const user of users.docs) {
                if (profiles.has(user.id)) visible.push(memberFields(user.data(), profiles.get(user.id)));
            }
        }
    }
    const contacts = enabled && me.acceptContacts ? await listContacts(viewerId) : [];
    return { enabled, joined: me.directory, acceptContacts: me.acceptContacts, contacts, ...filterMembers(visible, options) };
}

async function acceptedEvents(userId) {
    const snap = await getDocs(query(collection(db, 'registrations'), where('userId', '==', userId)));
    return new Set(snap.docs.map(ref => ref.data()).filter(item => item.status === 'accepted' && item.eventId &&
        !item.private && !item.isPrivate && !item.hidden && item.visibility !== 'private').map(item => item.eventId));
}

async function commonEvents(viewer, targetId) {
    const [mine, theirs] = await Promise.all([acceptedEvents(viewer.id), acceptedEvents(targetId)]);
    const events = [];
    const target = { id: targetId };
    for (const id of mine) {
        if (!theirs.has(id)) continue;
        const event = (await getDoc(doc(db, 'events', id))).data();
        if (event?.status !== 'active' || isHiddenEvent(event) ||
            !isEventVisibleTo(viewer, event) || !isEventVisibleTo(target, event) || await eligibilityError(event, viewer)) continue;
        if (!target.roles && (event.accessMode === 'role-required' || event.requirements?.allRoles?.length || event.requirements?.anyRoles?.length)) {
            const info = await require('../bot').fetchMemberRoleIds(targetId);
            target.roles = info?.isMember ? info.roleIds : [];
        }
        if (await eligibilityError(event, target)) continue;
        events.push({ id, title: event.title, startDate: event.startDate });
    }
    return events.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

async function directoryDetail(viewer, publicId) {
    const found = await findListedProfile(publicId);
    if (!found) throw new ProfileError(404, 'Profil nicht gefunden.');
    const contact = await relationship(viewer.id, found.userId, found.profile);
    const confirmed = contact?.state === 'confirmed';
    const result = await memberCard(found.userId, found.user, found.profile, null, confirmed);
    if (contact) result.contact = contact;
    if (shares(found.profile, 'commonEvents', confirmed) && viewer.id !== found.userId) {
        const me = await readProfile(viewer.id);
        if (me.directory && shares(me, 'commonEvents', confirmed)) {
            const shared = await commonEvents(viewer, found.userId);
            if (shared.length) result.commonEvents = shared;
        }
    }
    return result;
}

module.exports = { directoryDetail, listDirectory, filterMembers };
