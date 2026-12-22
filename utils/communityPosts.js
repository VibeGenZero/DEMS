/** Community publishing is independent of DEMS release notes and update checks. */
const { randomUUID } = require('node:crypto');
const { db, doc, getDoc, getDocs, setDoc, collection, query, where } = require('../firebaseAdmin');
const { getMedia, isMediaId } = require('./siteMedia');
const { withSiteLock } = require('./siteCommon');
const { parseLocalDateTime } = require('./localDateTime');
const { addAuditLog } = require('./eventUtils');
const { createKeyedLock } = require('./keyedLock');
const { notifyMember } = require('./memberNotices');

const withPostLock = createKeyedLock();
const posts = collection(db, 'communityPosts');
const postRef = id => doc(posts, id);
const listeners = new Set();

class PostError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function ensure(valid, message) {
    if (!valid) throw new PostError(400, message);
}

function checkVersion(post, version) {
    if (post.version !== version) {
        throw new PostError(409, 'Es gibt eine neue Version. Lade den Beitrag neu, bevor du fortfährst.');
    }
}

function publicationTime(input, now) {
    if (input.status === 'draft') return null;
    if (input.status === 'published') return now.toISOString();
    const local = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(input.publishLocal || '');
    const time = local ? parseLocalDateTime(local[3] + '.' + local[2] + '.' + local[1] + ' ' + local[4]) :
        (typeof input.publishedAt === 'string' && input.publishedAt.endsWith('Z') ? new Date(input.publishedAt) : null);
    ensure(time && time > now, 'Bitte wähle einen gültigen Zeitpunkt in der Zukunft.');
    return time.toISOString();
}

function postInput(input, roles, now) {
    function text(field, length, required = true) {
        const value = input[field] ?? '';
        ensure(typeof value === 'string' && value.length <= length && (!required || value.trim()),
            'Bitte prüfe die Pflichtfelder und Textlängen.');
        return value.trim();
    }
    const { status, scope, roleIds = [], imageId = '' } = input;
    ensure(['draft', 'scheduled', 'published'].includes(status), 'Ungültiger Veröffentlichungsstatus.');
    ensure(['public', 'members', 'roles'].includes(scope), 'Ungültige Zielgruppe.');
    ensure(Array.isArray(roleIds) && roleIds.length <= 50 &&
        (scope === 'roles' ? roleIds.length && roleIds.every(id => roles.some(role => role.id === id)) : !roleIds.length),
    'Bitte wähle die passenden Discord-Rollen aus.');
    ensure(imageId === '' || isMediaId(imageId), 'Das Bild ist ungültig.');
    for (const key of ['pinned', 'requiresConfirmation', 'notify']) {
        ensure(!Object.hasOwn(input, key) || typeof input[key] === 'boolean', 'Ungültige Veröffentlichungsoption.');
    }
    return {
        title: text('title', 120), category: text('category', 48), markdown: text('markdown', 16000, status !== 'draft'),
        summary: text('summary', 300, scope === 'public'), imageId, pinned: input.pinned === true, scope,
        roleIds: [...new Set(roleIds)], status, publishedAt: publicationTime(input, now),
        discordApproved: input.discordApproved === true && scope === 'public',
        discordChannelId: input.discordApproved === true && scope === 'public' ? input.discordChannelId : '',
        requiresConfirmation: input.requiresConfirmation === true, notify: input.notify === true
    };
}

function canReadPost(post, user, now = new Date()) {
    if (!user?.id || post?.status !== 'published' || !(Date.parse(post.publishedAt) <= now.getTime())) return false;
    return post.scope === 'members' || post.scope === 'public' ||
        (post.scope === 'roles' && Array.isArray(post.roleIds) && post.roleIds.some(id => user.roles?.includes(id)));
}

function postImage(id, image) {
    return image?.visibility === 'public' && ['banner', 'gallery'].includes(image.kind) && isMediaId(id)
        ? { id, alt: image.alt } : null;
}

async function editorImages() {
    const snap = await getDocs(collection(db, 'siteMedia'));
    return snap.docs.map(item => postImage(item.id, item.data())).filter(Boolean);
}

async function summaryCard(post) {
    const { id, title, summary, category, publishedAt, imageId } = post;
    const image = imageId ? postImage(imageId, await getMedia(imageId)) : null;
    return { id, title, summary, category, publishedAt, image };
}

function sortPosts(a, b) {
    return Number(b.pinned) - Number(a.pinned) || b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id);
}

function onPostPublished(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

async function notifyAudience(post) {
    const users = await getDocs(collection(db, 'users'));
    for (const entry of users.docs) {
        if (entry.id === post.updatedBy) continue;
        if (post.scope === 'roles') {
            const member = await require('../bot').fetchMemberRoleIds(entry.id);
            if (!member?.isMember || !canReadPost(post, { id: entry.id, roles: member.roleIds })) continue;
        }
        // The title might become restricted before the recipient opens the inbox.
        await notifyMember({
            userId: entry.id, type: 'news', sourceId: post.id, eventKey: String(post.version),
            message: 'Ein neuer Community-Beitrag ist verfügbar.', target: { type: 'news', id: post.id }
        });
    }
}

async function afterPublication(type, post, previous) {
    for (const listener of listeners) {
        try {
            await listener(structuredClone({ type, post, previous }));
        } catch (error) {
            console.error('Community publication follow-up failed:', error.message);
        }
    }
    if (post.status === 'published' && post.notify) {
        notifyAudience(post).catch(error => console.error('Community notification failed:', error.message));
    }
}

async function storedPost(id) {
    if (!isMediaId(id)) return null;
    const data = (await getDoc(postRef(id))).data();
    return data ? { ...data, id } : null;
}

async function persist(post, action) {
    const { id, ...data } = post;
    await setDoc(postRef(id), data);
    await addAuditLog(action, post.updatedBy, { version: post.version, status: post.status }, id);
}

function isDue(post, now) {
    return post?.status === 'scheduled' && Date.parse(post.publishedAt) <= now.getTime();
}

// The timer, detail view, feed and public cards may reach the same deadline together.
async function publishOne(id, now) {
    return withPostLock(id, async () => {
        const before = await storedPost(id);
        if (!isDue(before, now)) return before;
        const post = { ...before, status: 'published', updatedAt: now.toISOString() };
        await persist(post, 'PUBLISH_SCHEDULED_POST');
        await afterPublication('scheduled', post, before);
        return post;
    });
}

async function publishDue(now = new Date()) {
    const scheduled = await getDocs(query(posts, where('status', '==', 'scheduled')));
    for (const ref of scheduled.docs) {
        if (isDue(ref.data(), now)) await publishOne(ref.id, now);
    }
}

function startPostScheduler(waitFor) {
    const run = () => publishDue().catch(error => console.error('Scheduled publication failed:', error.message));
    Promise.resolve(waitFor).then(run);
    setInterval(run, 60000).unref();
}

async function savePost(id, input, editorId, guildRoles, now = new Date()) {
    const key = id || randomUUID();
    return withPostLock(key, async () => {
        const before = id ? await storedPost(id) : null;
        if (id && !before) throw new PostError(404, 'Beitrag nicht gefunden.');
        if (before) checkVersion(before, input.version);
        if (input.discordApproved) await require('./newsMirror').checkMirror(input, id);
        const next = {
            ...postInput(input, guildRoles, now), id: key, version: (before?.version || 0) + 1,
            createdBy: before?.createdBy || editorId, createdAt: before?.createdAt || now.toISOString(),
            updatedBy: editorId, updatedAt: now.toISOString()
        };
        await withSiteLock('page', async () => {
            if (next.imageId) ensure(postImage(next.imageId, await getMedia(next.imageId)), 'Bitte wähle ein freigegebenes Bild.');
            await persist(next, id ? 'UPDATE_COMMUNITY_POST' : 'CREATE_COMMUNITY_POST');
        });
        if (next.status === 'published') await afterPublication(before?.status === 'published' ? 'updated' : 'published', next, before);
        else if (before?.status === 'published') await afterPublication('withdrawn', next, before);
        return next;
    });
}

async function withdrawPost(id, version, editorId) {
    return withPostLock(id, async () => {
        const before = await storedPost(id);
        if (!before) throw new PostError(404, 'Beitrag nicht gefunden.');
        checkVersion(before, version);
        const next = { ...before, updatedBy: editorId, updatedAt: new Date().toISOString(),
            status: 'withdrawn', version: version + 1 };
        await persist(next, 'WITHDRAW_COMMUNITY_POST');
        await afterPublication('withdrawn', next, before);
        return next;
    });
}

async function readablePost(id, user, now = new Date()) {
    if (!user?.id) return null;
    const stored = await storedPost(id);
    const post = isDue(stored, now) ? await publishOne(id, now) : stored;
    return canReadPost(post, user, now) ? post : null;
}

async function allPosts(now) {
    await publishDue(now);
    const snapshot = await getDocs(posts);
    return snapshot.docs.map(entry => ({ ...entry.data(), id: entry.id }));
}

async function listPosts(user, options = {}, now = new Date()) {
    const term = String(options.q || '').toLocaleLowerCase('de');
    const visible = (await allPosts(now)).filter(item => canReadPost(item, user, now));
    const categories = [...new Set(visible.map(item => item.category))].sort((a, b) => a.localeCompare(b, 'de'));
    const matches = visible.filter(post => (!options.category || post.category === options.category) &&
        (!term || [post.title, post.summary, post.category].some(value => value.toLocaleLowerCase('de').includes(term))));
    const items = await Promise.all(matches.sort(sortPosts).map(async post => ({
        ...await summaryCard(post), pinned: post.pinned, requiresConfirmation: post.requiresConfirmation
    })));
    return { items, categories };
}

async function publicNewsCards(limit = 3, now = new Date()) {
    const items = (await allPosts(now)).filter(post => post.scope === 'public' && post.summary &&
        canReadPost(post, { id: 'public' }, now));
    const count = Number.isSafeInteger(limit) ? Math.min(20, Math.max(0, limit)) : 3;
    return Promise.all(items.sort(sortPosts).slice(0, count).map(summaryCard));
}

module.exports = {
    PostError, postInput, checkVersion, canReadPost, readablePost, listPosts, publicNewsCards, editorImages, summaryCard,
    publishDue, startPostScheduler, onPostPublished, savePost, withdrawPost, withPostLock, storedPost, allPosts
};
