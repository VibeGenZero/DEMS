/** Reader routes always enforce audience membership, even for editors and moderators. */
const router = require('express').Router();
const { requireAuth, requirePermission } = require('../middleware/auth');
const { getGuildRoles } = require('../bot');
const { getTimezone } = require('../utils/timezone');
const { PostError, editorImages, listPosts, savePost, withdrawPost } = require('../utils/communityPosts');
const { editorPosts, postDetail, interact } = require('../utils/postInteractions');
const { channels, editorDelivery, editorDeliveries, retryMirror, excerpt } = require('../utils/newsMirror');
const { configuredMessage } = require('../utils/messageTemplates');

router.use(requireAuth, (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});
router.use('/editor', requirePermission('news.edit'));

function fail(res, error) {
    if (error instanceof PostError) return res.status(error.status).json({ error: error.message });
    console.error('Community post request failed:', error);
    res.status(500).json({ error: 'Der Beitrag konnte nicht verarbeitet werden.' });
}

router.get('/editor', async (req, res) => {
    try {
        const [posts, images, roles] = await Promise.all([
            editorPosts(req.session.user), editorImages(), getGuildRoles(process.env.DISCORD_GUILD_ID)
        ]);
        res.json({ posts: await editorDeliveries(posts), discordChannels: await channels(), images,
            discordRoles: roles.map(({ id, name }) => ({ id, name })), timeZone: getTimezone() });
    } catch (error) {
        fail(res, error);
    }
});

router.post('/editor', async (req, res) => {
    try {
        const roles = await getGuildRoles(process.env.DISCORD_GUILD_ID);
        res.status(201).json(await editorDelivery(await savePost(null, req.body, req.session.user.id, roles)));
    } catch (error) {
        fail(res, error);
    }
});

router.put('/editor/:id', async (req, res) => {
    try {
        const roles = await getGuildRoles(process.env.DISCORD_GUILD_ID);
        res.json(await editorDelivery(await savePost(req.params.id, req.body, req.session.user.id, roles)));
    } catch (error) {
        fail(res, error);
    }
});

router.post('/editor/:id/withdraw', async (req, res) => {
    try {
        res.json(await editorDelivery(await withdrawPost(req.params.id, req.body.version, req.session.user.id)));
    } catch (error) {
        fail(res, error);
    }
});

router.get('/', async (req, res) => {
    try {
        res.json(await listPosts(req.session.user, req.query));
    } catch (error) {
        fail(res, error);
    }
});

router.get('/:id', async (req, res) => {
    try {
        res.json(await postDetail(req.params.id, req.session.user));
    } catch (error) {
        fail(res, error);
    }
});

router.post('/editor/discord-preview', async (req, res) => {
    try {
        if (req.body.scope !== 'public') throw new PostError(400, 'Nur öffentliche Kurzfassungen sind freigegeben.');
        const content = await configuredMessage('community', excerpt({ ...req.body, id: 'vorschau' }));
        res.json({ content });
    } catch (error) {
        res.status(400).json({ error: error.message || 'Vorschau nicht möglich.' });
    }
});

router.post('/editor/:id/retry', async (req, res) => {
    try {
        const result = await retryMirror(req.params.id);
        await require('../utils/eventUtils').addAuditLog('RETRY_COMMUNITY_MIRROR', req.session.user.id, result.delivery.state, req.params.id);
        res.json(result);
    } catch (error) { fail(res, error); }
});

router.post('/:id/confirm', async (req, res) => {
    try {
        res.json(await interact(req.params.id, req.session.user, req.body.version, 'confirm'));
    } catch (error) {
        fail(res, error);
    }
});

router.put('/:id/reactions/:type', async (req, res) => {
    try {
        res.json(await interact(req.params.id, req.session.user, req.body.version, 'react',
            { type: req.params.type, active: req.body.active }));
    } catch (error) {
        fail(res, error);
    }
});

router.post('/:id/comments', async (req, res) => {
    try {
        res.status(201).json(await interact(req.params.id, req.session.user, req.body.version, 'comment', req.body));
    } catch (error) {
        fail(res, error);
    }
});

router.delete('/:id/comments/:commentId', async (req, res) => {
    try {
        res.json(await interact(req.params.id, req.session.user, null, 'remove', { commentId: req.params.commentId }));
    } catch (error) {
        fail(res, error);
    }
});

module.exports = router;
