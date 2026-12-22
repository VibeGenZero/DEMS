const express = require('express');
const { requirePermission } = require('../middleware/auth');
const { addAuditLog } = require('../utils/eventUtils');
const { liveTypes, resolveSiteBlocks } = require('../utils/siteLive');
const { getEffectivePermissions } = require('../utils/permissions');

async function canDesign(user) {
    return (await getEffectivePermissions(user)).includes('site.design');
}
const {
    SitePageError, getSiteDraft, getPublishedSite, listSiteHistory, getSiteSnapshot,
    saveSiteDraft, publishSite, withdrawSite, restoreSiteDraft
} = require('../utils/sitePages');

const router = express.Router();
router.use(requirePermission('site.edit'));

/** Build a guarded editor handler. Only successful mutations add audit metadata. */
function editorHandler(operation, action) {
    return async (req, res) => {
        try {
            const userId = req.session.user.id;
            const source = req.params.revision;
            if (source !== undefined && !/^[1-9]\d*$/.test(source)) {
                throw new SitePageError(400, 'Ungültige Versionsnummer.');
            }
            const sourceRevision = source === undefined ? undefined : Number(source);
            const result = await operation({ body: req.body, userId, user: req.session.user, sourceRevision });
            if (action) {
                const details = { revision: result.revision };
                if (sourceRevision !== undefined) details.sourceRevision = sourceRevision;
                await addAuditLog(action, userId, details);
            }
            res.set('Cache-Control', 'private, no-store').json(result);
        } catch (err) {
            if (err instanceof SitePageError) return res.status(err.status).json({ error: err.message });
            console.error('MiniPage editor failed:', err.message);
            res.status(500).json({ error: 'Die MiniPage konnte nicht geladen oder gespeichert werden.' });
        }
    };
}

router.get('/live', editorHandler(({ user }) => resolveSiteBlocks({
    blocks: liveTypes.map(type => ({ type, settings: { limit: 10 } }))
}, user, { editor: true })));
router.get('/draft', editorHandler(getSiteDraft));
router.put('/draft', editorHandler(async ({ body, userId, user }) =>
    saveSiteDraft(body, userId, await canDesign(user)), 'SAVE_SITE_DRAFT'));
router.get('/published', editorHandler(getPublishedSite));
router.post('/published', editorHandler(({ body, userId }) => publishSite(body.revision, userId), 'PUBLISH_SITE'));
router.delete('/published', editorHandler(({ body, userId }) => withdrawSite(body.revision, userId), 'WITHDRAW_SITE'));
router.get('/history', editorHandler(listSiteHistory));
router.get('/history/:revision', editorHandler(({ sourceRevision }) => getSiteSnapshot(sourceRevision)));
router.post('/history/:revision/restore', editorHandler(async ({ body, sourceRevision, userId, user }) =>
    restoreSiteDraft(body.revision, sourceRevision, userId, await canDesign(user)), 'RESTORE_SITE_DRAFT'));

module.exports = router;
