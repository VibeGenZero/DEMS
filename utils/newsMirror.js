/** Only expressly released excerpts may leave the community site. */
const { buildSiteUrl } = require('./eventUrl');
const { configuredMessage } = require('./messageTemplates');
const { deliveryReceipt, syncPublication } = require('./discordDelivery');
const { onPostPublished, withPostLock, storedPost, allPosts, PostError } = require('./communityPosts');
const { collection, db, getDocs } = require('../firebaseAdmin');

const keyOf = id => 'community-' + id;
const newsReceipt = id => deliveryReceipt(keyOf(id));
const channels = async () => (await require('../bot').getPublicGuildChannels(process.env.DISCORD_GUILD_ID, { postsOnly: true }))
    .filter(row => row.type === 'text').map(({ id, name }) => ({ id, name }));

function excerpt(post) {
    return { 'post.title': post.title, 'post.category': post.category, 'post.summary': post.summary, 'post.url': buildSiteUrl('community/' + post.id) };
}

async function checkMirror(input, id) {
    if (!input.discordApproved) return;
    if (input.discordApproved !== true || input.scope !== 'public' || !input.discordChannelId) {
        throw new PostError(400, 'Nur eine öffentliche Kurzfassung mit gewähltem Kanal kann auf Discord erscheinen.');
    }
    const previous = id ? await newsReceipt(id) : null;
    if (previous?.messageId && input.discordChannelId !== previous.channelId) throw new PostError(400, 'Der Kanal der vorhandenen Nachricht ist festgelegt.');
    const selected = (await channels()).find(item => item.id === input.discordChannelId);
    if (!selected && previous?.channelId !== input.discordChannelId) throw new PostError(400, 'Wähle einen verfügbaren öffentlichen Textkanal.');
    try { await configuredMessage('community', excerpt({ ...input, id: id || '00000000-0000-0000-0000-000000000000' })); }
    catch (error) { throw new PostError(400, error.message); }
}

async function mirrorPost(post, publish) {
    const key = keyOf(post.id);
    const receipt = await newsReceipt(post.id);
    if (post.status !== 'published' || post.scope !== 'public' || !post.discordApproved || !post.discordChannelId) {
        if (!receipt?.messageId) return null;
        return syncPublication({ key, channelId: receipt.channelId, content: 'Dieser Beitrag wurde zurückgezogen.', withdrawn: true, revision: post.version }, publish);
    }
    const content = await configuredMessage('community', excerpt(post));
    return syncPublication({ key, channelId: post.discordChannelId, content, revision: post.version }, publish);
}

/** Recover a crash between committing a post and starting its Discord update.
 * @param {Function} [publish] -> Transport.
 * @returns {Promise<void>} -> Settles after all outstanding updates.
 */
async function reconcileNews(publish) {
    const receipts = await deliveryIndex();
    for (const candidate of await allPosts()) {
        const receipt = receipts.get(candidate.id);
        if (!candidate.discordApproved && !receipt?.messageId) continue;
        if (receipt && (receipt.state === 'failed' || receipt.state === 'unknown' ||
            (receipt.state === 'sending' && !receipt.messageId) ||
            (receipt.state !== 'sending' && receipt.revision === candidate.version &&
                (receipt.state === 'sent') === (candidate.status === 'published' && candidate.discordApproved)))) continue;
        await withPostLock(candidate.id, async () => {
            const post = await storedPost(candidate.id);
            if (post) await mirrorPost(post, publish);
        });
    }
}

async function deliveryIndex() {
    const docs = (await getDocs(collection(db, 'discordDeliveries'))).docs;
    return new Map(docs.filter(entry => entry.id.startsWith('community-')).map(entry => [entry.id.slice('community-'.length), entry.data()]));
}

async function editorDeliveries(posts) {
    const receipts = await deliveryIndex();
    return Promise.all(posts.map(post => editorDelivery(post, receipts.get(post.id) || null)));
}

function startNewsMirror(publish, ready) {
    if (ready) Promise.resolve(ready).then(() => reconcileNews(publish))
        .catch(() => console.error('Discord-Beiträge konnten nicht abgeglichen werden.'));
    return onPostPublished(({ post }) => mirrorPost(post, publish));
}

async function editorDelivery(post, known) {
    const result = known === undefined ? await newsReceipt(post.id) : known;
    if (!result) return post;
    const { state, messageId, channelId } = result;
    return { ...post, delivery: { state: state === 'sending' ? 'unknown' : state, messageId, channelId } };
}

async function retryMirror(id) {
    return withPostLock(id, async () => {
        const post = await storedPost(id);
        if (!post) throw new PostError(404, 'Beitrag nicht gefunden.');
        const prior = await newsReceipt(id);
        if (!prior || !['failed', 'unknown', 'sending'].includes(prior.state) || (prior.state !== 'failed' && !prior.messageId)) {
            throw new PostError(409, 'Bitte prüfe zuerst die vorhandene Nachricht im Kanal.');
        }
        await mirrorPost(post);
        return editorDelivery(post);
    });
}

module.exports = { startNewsMirror, reconcileNews, newsReceipt, mirrorPost, editorDelivery, editorDeliveries, checkMirror, retryMirror, channels, excerpt };
