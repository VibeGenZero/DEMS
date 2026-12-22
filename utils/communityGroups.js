/** Closed, opt-in groups. A group lead has no installation or event-management privileges. */
const { randomUUID } = require('node:crypto');
const { db, doc, getDoc, getDocs, setDoc, collection, writeBatch } = require('../firebaseAdmin');
const { createKeyedLock } = require('./keyedLock');
const { ProfileError, findListedProfile } = require('./communityProfile');
const { confirmedContactIds, listContacts } = require('./communityContacts');
const { withSiteLock } = require('./siteCommon');
const { getMedia, isMediaId } = require('./siteMedia');
const { eventOptions, visibleInvites, sendEventInvites, removeGroupEvents } = require('./groupInvitations');
const { notifyMember } = require('./memberNotices');

const withGroupLock = createKeyedLock();
const groups = collection(db, 'communityGroups');
const groupRef = id => doc(groups, id);
const memberOf = (group, userId) => group.members.find(item => item.userId === userId);
const membership = userId => ({ id: randomUUID(), userId, joinedAt: new Date().toISOString() });
const missing = () => new ProfileError(404, 'Gruppe nicht gefunden.');
const userInfo = async id => (await getDoc(doc(db, 'users', id))).data();

async function groupFor(id, userId, { invitation = false, leader = false } = {}) {
    if (!isMediaId(id)) throw missing();
    const group = (await getDoc(groupRef(id))).data();
    if (!group || !(memberOf(group, userId) || (invitation && group.invites.some(row => row.userId === userId)))) throw missing();
    if (leader && group.leaderId !== userId) throw new ProfileError(403, 'Nur die Gruppenleitung darf das.');
    return { ...group, id };
}

async function banner(id) {
    const data = await getMedia(id);
    return data?.visibility === 'public' && data.kind === 'banner' ? { id, alt: data.alt } : null;
}

async function saveGroup(userId, input, id = null) {
    const key = id || randomUUID();
    return withGroupLock(key, async () => {
        const previous = id ? await groupFor(id, userId, { leader: true }) : null;
        const { name, description = '', bannerId = '' } = input;
        if (typeof name !== 'string' || !name.trim() || name.length > 80 || typeof description !== 'string' || description.length > 600) {
            throw new ProfileError(400, 'Gib der Gruppe einen Namen bis 80 Zeichen und eine Beschreibung bis 600 Zeichen.');
        }
        const now = new Date().toISOString();
        const base = previous || { leaderId: userId, members: [membership(userId)], invites: [], createdAt: now };
        const next = { ...base, id: key, name: name.trim(), description: description.trim(), bannerId, updatedAt: now };
        await withSiteLock('page', async () => {
            if (bannerId !== '' && !await banner(bannerId)) throw new ProfileError(400, 'Bitte wähle ein freigegebenes Banner.');
            await setDoc(groupRef(key), next);
        });
        return { id: key };
    });
}

async function myGroups(userId) {
    const joined = [];
    const invites = [];
    for (const row of (await getDocs(groups)).docs) {
        const group = row.data();
        if (memberOf(group, userId)) {
            joined.push({ id: row.id, name: group.name, leader: group.leaderId === userId });
        } else if (group.invites.some(item => item.userId === userId)) {
            const leader = await userInfo(group.leaderId);
            invites.push({ id: row.id, name: group.name, from: leader?.displayName || 'Mitglied' });
        }
    }
    return { joined, invites };
}

async function groupDetails(id, user) {
    const group = await groupFor(id, user.id);
    const leader = group.leaderId === user.id;
    const members = [];
    for (const item of group.members) {
        const person = await userInfo(item.userId);
        if (person) members.push({ id: item.id, displayName: person.displayName || 'Mitglied', leader: item.userId === group.leaderId });
    }
    const result = {
        id, name: group.name, description: group.description, banner: await banner(group.bannerId), leader, members,
        events: await visibleInvites(id, memberOf(group, user.id).id, user)
    };
    if (leader) {
        result.invites = [];
        for (const item of group.invites) {
            const person = await userInfo(item.userId);
            if (person) result.invites.push({ id: item.id, displayName: person.displayName || 'Mitglied' });
        }
        result.contacts = (await listContacts(user.id)).filter(item => item.state === 'confirmed');
        result.eventOptions = await eventOptions(user, id);
    }
    return result;
}

async function dissolve(group, batch) {
    batch.delete(groupRef(group.id));
    await removeGroupEvents(group.id, batch);
}

async function membershipChange(id, userId, { action, publicId, memberId }) {
    return withGroupLock(id, async () => {
        const reply = action === 'accept' || action === 'decline';
        const leader = ['invite', 'transfer', 'dissolve', 'cancel'].includes(action);
        const group = await groupFor(id, userId, { invitation: reply, leader });
        const now = new Date().toISOString();
        let notice;
        if (reply) {
            if (!group.invites.some(item => item.userId === userId)) throw new ProfileError(409, 'Diese Einladung ist nicht mehr offen.');
            if (action === 'accept') {
                if (!(await confirmedContactIds(userId)).includes(group.leaderId)) throw new ProfileError(403, 'Der Kontakt besteht nicht mehr.');
                group.members.push(membership(userId));
            }
            group.invites = group.invites.filter(item => item.userId !== userId);
        } else if (action === 'invite') {
            const target = await findListedProfile(publicId);
            if (!target || target.user.acceptInvitations === false || !(await confirmedContactIds(userId)).includes(target.userId)) {
                throw new ProfileError(403, 'Nur bestätigte Kontakte mit offenen Einladungen können eingeladen werden.');
            }
            if (memberOf(group, target.userId) || group.invites.some(row => row.userId === target.userId)) {
                throw new ProfileError(409, 'Diese Person ist bereits eingeladen oder Mitglied.');
            }
            notice = { id: randomUUID(), userId: target.userId, createdAt: now };
            group.invites.push(notice);
        } else if (action === 'cancel') {
            if (!group.invites.some(row => row.id === memberId)) throw new ProfileError(404, 'Einladung nicht gefunden.');
            group.invites = group.invites.filter(row => row.id !== memberId);
        } else if (action === 'transfer') {
            const successor = group.members.find(item => item.id === memberId && item.userId !== userId);
            if (!successor) throw new ProfileError(400, 'Wähle ein anderes Gruppenmitglied.');
            group.leaderId = successor.userId;
            group.invites = [];
        } else if (action === 'leave') {
            if (group.leaderId === userId) throw new ProfileError(409, 'Übergib zuerst die Leitung oder löse eine leere Gruppe auf.');
            group.members = group.members.filter(item => item.userId !== userId);
        } else if (action === 'dissolve') {
            if (group.members.length > 1) throw new ProfileError(409, 'Übergib zuerst die Leitung.');
            const batch = writeBatch(db);
            await dissolve(group, batch);
            await batch.commit();
            return { dissolved: true };
        } else {
            throw new ProfileError(400, 'Ungültige Gruppenaktion.');
        }
        await setDoc(groupRef(id), { ...group, updatedAt: now });
        if (notice) await notifyMember({ userId: notice.userId, type: 'community', sourceId: id, eventKey: notice.id,
            message: 'Du hast eine Gruppeneinladung erhalten.', target: { type: 'profile', id: 'groups' } });
        return { success: true };
    });
}

async function inviteToEvent(id, eventId, actor) {
    return withGroupLock(id, async () => sendEventInvites(await groupFor(id, actor.id, { leader: true }), eventId, actor));
}

// Deletion cannot wait for an interactive handover. The longest-standing remaining member takes over.
async function removeGroupAccount(userId, batch) {
    for (const row of (await getDocs(groups)).docs) {
        const group = row.data();
        if (!memberOf(group, userId) && !group.invites.some(item => item.userId === userId)) continue;
        group.members = group.members.filter(item => item.userId !== userId);
        if (!group.members.length) {
            await dissolve(group, batch);
            continue;
        }
        group.invites = group.leaderId === userId ? [] : group.invites.filter(item => item.userId !== userId);
        if (group.leaderId === userId) group.leaderId = group.members[0].userId;
        batch.set(row.ref, { ...group, updatedAt: new Date().toISOString() });
    }
}

module.exports = { myGroups, groupDetails, membershipChange, saveGroup, inviteToEvent, removeGroupAccount };
