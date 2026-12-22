/** The member-facing projection is an allow-list, never a copy of the account document. */
const { randomUUID } = require('node:crypto');
const { db, doc, getDoc, getDocs, collection, query, where } = require('../firebaseAdmin');
const { commitProfile } = require('./contactStore');
const { collectionName } = require('../plugin-sdk/data');
const { pluginHost } = require('../plugin-sdk');
const { getMedia, isMediaId } = require('./siteMedia');
const { withSiteLock } = require('./siteCommon');
const { profileSummary } = require('./profileSummary');

const fields = ['description', 'games', 'interests', 'platforms', 'playTimes'];
const sections = [...fields, 'banner', 'badges', 'gamertags', 'commonEvents'];
const writable = [...fields, 'bannerId', 'badgeIds', 'visibility', 'directory', 'acceptContacts'];
const profileRef = userId => doc(db, 'memberProfiles', userId);
const directoryRef = doc(db, 'directorySettings', 'config');
const directoryEnabled = async () => (await getDoc(directoryRef)).data()?.enabled === true;
const strings = value => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];
const text = value => typeof value === 'string' ? value : '';
const visible = (profile, key, contact) => profile.visibility?.[key] === 'members' ||
    (contact && profile.visibility?.[key] === 'contacts');

class ProfileError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function ensure(valid, message) {
    if (!valid) throw new ProfileError(400, message);
}

function profileFields(input = {}) {
    return {
        publicId: text(input.publicId),
        directory: input.directory === true,
        acceptContacts: input.directory === true && input.acceptContacts === true,
        description: text(input.description),
        playTimes: text(input.playTimes),
        games: strings(input.games),
        platforms: strings(input.platforms),
        interests: strings(input.interests),
        bannerId: text(input.bannerId),
        badgeIds: strings(input.badgeIds),
        visibility: Object.fromEntries(sections.map(key => [key,
            ['members', 'contacts'].includes(input.visibility?.[key]) ? input.visibility[key] : 'private']))
    };
}

async function readProfile(userId) {
    return profileFields((await getDoc(profileRef(userId))).data());
}

async function memberInterests(userId) {
    const profile = await readProfile(userId);
    return visible(profile, 'interests') ? profile.interests : [];
}

function checkedList(input, count, size) {
    ensure(Array.isArray(input) && input.length <= count && input.every(value =>
        typeof value === 'string' && value.trim() && value.length <= size && !/[\n\r,]/.test(value)),
    'Bitte gib höchstens ' + count + ' Einträge mit jeweils bis zu ' + size + ' Zeichen an.');
    const values = input.map(item => item.trim());
    return [...new Map(values.map(value => [value.toLowerCase(), value])).values()];
}

function profileInput(before, input) {
    ensure(input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).every(key => writable.includes(key)),
        'Ungültige Profilfelder.');
    const next = profileFields(before);
    for (const [field, size] of [['description', 600], ['playTimes', 180]]) {
        if (!Object.hasOwn(input, field)) continue;
        ensure(typeof input[field] === 'string' && input[field].length <= size, 'Höchstens ' + size + ' Zeichen eingeben.');
        next[field] = input[field].trim();
    }
    for (const key of ['games', 'interests', 'platforms']) {
        if (Object.hasOwn(input, key)) next[key] = checkedList(input[key], 20, 48);
    }
    if (Object.hasOwn(input, 'badgeIds')) next.badgeIds = checkedList(input.badgeIds, 6, 160);
    if (Object.hasOwn(input, 'bannerId')) {
        ensure(input.bannerId === '' || isMediaId(input.bannerId), 'Ungültiges Profilbanner.');
        next.bannerId = input.bannerId;
    }
    if (Object.hasOwn(input, 'visibility')) {
        const visibility = input.visibility;
        ensure(visibility && typeof visibility === 'object' && !Array.isArray(visibility) &&
            Object.entries(visibility).every(([key, mode]) => sections.includes(key) && ['members', 'private', 'contacts'].includes(mode)),
        'Ungültige Sichtbarkeit.');
        Object.assign(next.visibility, visibility);
    }
    if (Object.hasOwn(input, 'directory')) {
        ensure(typeof input.directory === 'boolean', 'Ungültige Auswahl für das Verzeichnis.');
        next.directory = input.directory;
        next.publicId = input.directory ? next.publicId || randomUUID() : '';
    }
    if (Object.hasOwn(input, 'acceptContacts')) {
        ensure(typeof input.acceptContacts === 'boolean', 'Ungültige Kontaktauswahl.');
        next.acceptContacts = input.acceptContacts;
    }
    if (!next.directory) next.acceptContacts = false;
    return next;
}

function releasedBanner(id, data) {
    return data?.visibility === 'public' && data.kind === 'banner' && isMediaId(id) ? { id, alt: data.alt } : null;
}

async function profileBanners() {
    const snap = await getDocs(collection(db, 'siteMedia'));
    return snap.docs.map(item => releasedBanner(item.id, item.data())).filter(Boolean);
}

// Read the plugin's current consent at display time. Never persist a copy in the core profile.
async function gameProfile(userId) {
    try {
        if (!pluginHost().isEnabled('spielesuche')) return null;
        const data = (await getDoc(doc(db, collectionName('spielesuche', 'profiles'), userId))).data();
        return data?.showTags === true ? text(data.tags).trim() : '';
    } catch {
        return null;
    }
}

const selected = (profile, badges) => badges.filter(badge => badge.unlocked && profile.badgeIds.includes(badge.id));

async function ownerProfile(userId, badges) {
    const profile = await readProfile(userId);
    const [enabled, gamertags] = await Promise.all([directoryEnabled(), gameProfile(userId)]);
    return { ...profile, badgeIds: selected(profile, badges).map(item => item.id), directoryEnabled: enabled, gamertags };
}

function memberFields(user, profile, contact = false) {
    const result = { displayName: user.displayName || 'Mitglied', avatar: user.avatar || '' };
    if (profile.directory && profile.publicId) result.publicId = profile.publicId;
    for (const key of fields) {
        if (visible(profile, key, contact) && profile[key].length) result[key] = profile[key];
    }
    return result;
}

async function memberCard(userId, user, profile, earned, contact = false) {
    const result = memberFields(user, profile, contact);
    if (visible(profile, 'banner', contact) && profile.bannerId) {
        const banner = releasedBanner(profile.bannerId, await getMedia(profile.bannerId));
        if (banner) result.banner = banner;
    }
    if (visible(profile, 'gamertags', contact)) {
        const tags = await gameProfile(userId);
        if (tags) result.gamertags = tags;
    }
    if (visible(profile, 'badges', contact) && profile.badgeIds.length) {
        const badges = earned || (await profileSummary(userId)).badges;
        const picked = selected(profile, badges).map(({ name, icon }) => ({ name, icon }));
        if (picked.length) result.badges = picked;
    }
    return result;
}

async function findListedProfile(publicId) {
    if (!isMediaId(publicId) || !await directoryEnabled()) return null;
    const matches = await getDocs(query(collection(db, 'memberProfiles'), where('publicId', '==', publicId)));
    const ref = matches.docs.find(item => item.data().directory === true);
    if (!ref) return null;
    const user = (await getDoc(doc(db, 'users', ref.id))).data();
    return user ? { userId: ref.id, user, profile: profileFields(ref.data()) } : null;
}

async function editProfile(userId, input, preview = false) {
    const user = (await getDoc(doc(db, 'users', userId))).data();
    if (!user) throw new ProfileError(404, 'Konto nicht gefunden.');
    const { badges } = await profileSummary(userId);
    return withSiteLock('page', async () => {
        const before = await readProfile(userId);
        const next = profileInput(before, input);
        if (!before.directory && next.directory && !await directoryEnabled()) {
            throw new ProfileError(403, 'Das Mitgliederverzeichnis ist deaktiviert.');
        }
        if (next.bannerId) ensure(releasedBanner(next.bannerId, await getMedia(next.bannerId)), 'Bitte wähle ein freigegebenes Banner.');
        if (input.badgeIds) ensure(selected(next, badges).length === next.badgeIds.length, 'Bitte wähle nur erreichte Badges.');
        if (preview) return memberCard(userId, user, next, badges);
        await commitProfile(profileRef(userId), { ...next, updatedAt: new Date().toISOString() },
            before.acceptContacts && !next.acceptContacts);
        return ownerProfile(userId, badges);
    });
}

module.exports = {
    ProfileError, profileFields, profileInput, memberInterests, memberCard, memberFields, readProfile, visible,
    profileBanners, ownerProfile, editProfile, directoryEnabled, directoryRef, findListedProfile
};
