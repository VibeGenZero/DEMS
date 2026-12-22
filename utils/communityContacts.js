const { randomUUID } = require('node:crypto');
const { db, doc, getDoc, setDoc } = require('../firebaseAdmin');
const { ProfileError, readProfile, findListedProfile, directoryEnabled } = require('./communityProfile');
const { withContactLock, contactRef, relationships } = require('./contactStore');
const { notifyMember } = require('./memberNotices');

const unavailable = () => new ProfileError(404, 'Kontakt nicht verfügbar.');
const eligible = profile => profile.directory && profile.acceptContacts;
const otherId = (userId, edge) => edge.senderId === userId ? edge.receiverId : edge.senderId;
const hour = 3600000;

function descriptor(userId, edge) {
    const state = edge.state === 'confirmed' ? 'confirmed' : edge.senderId === userId ? 'outgoing' : 'incoming';
    return { id: edge.id, state };
}

async function relationship(viewerId, targetId, target) {
    if (viewerId === targetId || !eligible(target) || !eligible(await readProfile(viewerId))) return null;
    const edge = (await getDoc(contactRef(viewerId, targetId))).data();
    if (!edge || edge.state === 'ended') return { state: 'available' };
    return descriptor(viewerId, edge);
}

async function activeContacts(userId, confirmedOnly) {
    if (!await directoryEnabled() || !eligible(await readProfile(userId))) return [];
    const result = [];
    for (const row of await relationships(userId)) {
        const edge = row.data();
        if (edge.state === 'ended' || (confirmedOnly && edge.state !== 'confirmed')) continue;
        const id = otherId(userId, edge);
        const profile = await readProfile(id);
        if (eligible(profile)) result.push({ id, profile, edge });
    }
    return result;
}

async function confirmedContactIds(userId) {
    return (await activeContacts(userId, true)).map(row => row.id);
}

async function listContacts(userId) {
    const items = [];
    for (const { id, edge, profile } of await activeContacts(userId, false)) {
        const user = (await getDoc(doc(db, 'users', id))).data();
        if (user) items.push({ ...descriptor(userId, edge), publicId: profile.publicId, displayName: user.displayName || 'Mitglied' });
    }
    return items.sort((a, b) => a.displayName.localeCompare(b.displayName, 'de'));
}

async function notify(edge, userId, message) {
    await notifyMember({ userId, type: 'community', sourceId: edge.id, eventKey: edge.state, message,
        target: { type: 'profile', id: 'directory' } });
}

async function requestContact(userId, publicId, now = new Date()) {
    const edge = await withContactLock(async () => {
        if (!eligible(await readProfile(userId))) throw new ProfileError(403, 'Aktiviere Kontakte in deinem Profil.');
        const target = await findListedProfile(publicId);
        if (!target || !eligible(target.profile)) throw unavailable();
        if (target.userId === userId) throw new ProfileError(400, 'Du kannst dich nicht selbst hinzufügen.');
        const ref = contactRef(userId, target.userId);
        const before = (await getDoc(ref)).data();
        if (before && before.state !== 'ended') throw new ProfileError(409, 'Es besteht bereits eine Anfrage oder ein Kontakt.');
        const recent = (await relationships(userId)).filter(item =>
            item.data().senderId === userId && now - Date.parse(item.data().createdAt) < hour);
        if (recent.length >= 10 || (before && now - Date.parse(before.updatedAt) < 24 * hour)) {
            throw new ProfileError(429, 'Bitte warte, bevor du erneut eine Anfrage sendest.');
        }
        const data = { id: randomUUID(), senderId: userId, receiverId: target.userId, state: 'pending',
            createdAt: now.toISOString(), updatedAt: now.toISOString() };
        await setDoc(ref, data);
        return data;
    });
    await notify(edge, edge.receiverId, 'Du hast eine Kontaktanfrage erhalten.');
    return descriptor(userId, edge);
}

async function changeContact(userId, id, action) {
    const next = await withContactLock(async () => {
        const match = (await relationships(userId)).find(item => item.data().id === id && item.data().state !== 'ended');
        if (!match) throw unavailable();
        const edge = match.data();
        const receiver = edge.receiverId === userId;
        if (edge.state === 'confirmed' ? action !== 'remove' : receiver ? !['accept', 'decline'].includes(action) : action !== 'cancel') {
            throw new ProfileError(403, 'Diese Kontaktaktion ist nicht erlaubt.');
        }
        if (action === 'accept' && (!await directoryEnabled() || !eligible(await readProfile(userId)) ||
            !eligible(await readProfile(edge.senderId)))) throw unavailable();
        const data = { ...edge, state: action === 'accept' ? 'confirmed' : 'ended', updatedAt: new Date().toISOString() };
        await setDoc(match.ref, data);
        return data;
    });
    if (action === 'accept') await notify(next, next.senderId, 'Deine Kontaktanfrage wurde angenommen.');
    return { state: next.state };
}

module.exports = { requestContact, changeContact, listContacts, relationship, confirmedContactIds };
