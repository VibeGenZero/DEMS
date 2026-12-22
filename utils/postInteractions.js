/** Bind each interaction to the exact version the member saw. */
const { randomUUID } = require('node:crypto');
const { db, doc, collection, getDocs, getDoc, setDoc, deleteDoc, query, where } = require('../firebaseAdmin');
const { getEffectivePermissions } = require('./permissions');
const { addAuditLog } = require('./eventUtils');
const {
    PostError, checkVersion, readablePost, canReadPost, storedPost, allPosts, summaryCard, withPostLock
} = require('./communityPosts');

const types = ['like', 'thanks', 'celebrate'];
const tables = ['communityConfirmations', 'communityReactions', 'communityComments'];
const refs = (post, user) => post.id + '_' + post.version + '_' + user.id;
const notFound = () => new PostError(404, 'Beitrag nicht gefunden.');

async function records(name, post) {
    const snapshot = await getDocs(query(collection(db, name), where('postId', '==', post.id)));
    return snapshot.docs.map(record => ({ ...record.data(), id: record.id })).filter(item => item.version === post.version);
}

async function editorPosts(user) {
    const posts = await allPosts(new Date());
    return Promise.all(posts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(async post => {
        if (post.requiresConfirmation && canReadPost(post, user)) {
            return { ...post, confirmationCount: (await records('communityConfirmations', post)).length };
        }
        return post;
    }));
}

async function postDetail(id, user) {
    const post = await readablePost(id, user);
    if (!post) throw notFound();
    const [card, comments, votes, permissions, confirmed] = await Promise.all([
        summaryCard(post), records('communityComments', post), records('communityReactions', post),
        getEffectivePermissions(user), post.requiresConfirmation && getDoc(doc(db, 'communityConfirmations', refs(post, user)))
    ]);
    const reactions = Object.fromEntries(types.map(type => {
        const relevant = votes.filter(item => item.type === type);
        return [type, { count: relevant.length, mine: relevant.some(item => item.userId === user.id) }];
    }));
    return {
        ...card, version: post.version, pinned: post.pinned, markdown: post.markdown, requiresConfirmation: post.requiresConfirmation,
        confirmed: !!confirmed && confirmed.exists(), reactions,
        comments: comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(comment => ({
            id: comment.id, displayName: comment.displayName, text: comment.text, createdAt: comment.createdAt,
            canRemove: comment.userId === user.id || permissions.includes('comments.moderate')
        }))
    };
}

async function interact(id, user, version, action, input = {}) {
    // A scheduled publication may acquire the lock, so resolve it before entering the write section.
    if (!await readablePost(id, user)) throw notFound();
    return withPostLock(id, async () => {
        const post = await storedPost(id);
        if (!canReadPost(post, user)) throw notFound();
        if (action !== 'remove') checkVersion(post, version);
        const common = { userId: user.id, postId: id, version: post.version, createdAt: new Date().toISOString() };
        if (action === 'confirm') {
            if (!post.requiresConfirmation) throw new PostError(400, 'Keine Bestätigung erforderlich.');
            const ref = doc(db, 'communityConfirmations', refs(post, user));
            if (!(await getDoc(ref)).exists()) await setDoc(ref, common);
            return { confirmed: true };
        }
        if (action === 'react') {
            if (!types.includes(input.type) || typeof input.active !== 'boolean') throw new PostError(400, 'Ungültige Reaktion.');
            const ref = doc(db, 'communityReactions', refs(post, user) + '_' + input.type);
            if (input.active) await setDoc(ref, { ...common, type: input.type });
            else await deleteDoc(ref);
            return { active: input.active };
        }
        if (action === 'comment') {
            const text = typeof input.text === 'string' ? input.text.trim() : '';
            if (!text || text.length > 1000) throw new PostError(400, 'Schreibe einen Kommentar mit 1 bis 1.000 Zeichen.');
            const commentId = randomUUID();
            await setDoc(doc(db, 'communityComments', commentId), { ...common, displayName: user.displayName || 'Mitglied', text });
            return { id: commentId };
        }
        if (action !== 'remove') throw new PostError(400, 'Ungültige Aktion.');
        const ref = doc(db, 'communityComments', input.commentId);
        const comment = (await getDoc(ref)).data();
        if (comment?.postId !== id || comment.version !== post.version) throw new PostError(404, 'Kommentar nicht gefunden.');
        const own = comment.userId === user.id;
        if (!own && !(await getEffectivePermissions(user)).includes('comments.moderate')) {
            throw new PostError(403, 'Keine Berechtigung zur Moderation.');
        }
        await deleteDoc(ref);
        if (!own) await addAuditLog('MODERATE_COMMUNITY_COMMENT', user.id, { postId: id }, input.commentId);
        return { removed: true };
    });
}

async function erasePostInteractions(userId, batch) {
    for (const table of tables) {
        const entries = await getDocs(query(collection(db, table), where('userId', '==', userId)));
        for (const row of entries.docs) batch.delete(row.ref);
    }
}

module.exports = { postDetail, editorPosts, interact, erasePostInteractions };
