/** Designers can inspect released images and the theme, never unpublished article content. */
const router = require('express').Router();
const { requirePermission } = require('../middleware/auth');
const { db, collection, getDocs, query, where } = require('../firebaseAdmin');
const { getSiteDraft, saveSiteDesign, SitePageError } = require('../utils/sitePages');
const { addAuditLog } = require('../utils/eventUtils');

router.use(requirePermission('site.design'));
router.get('/', async (req, res) => {
    try {
        const { revision, theme } = await getSiteDraft();
        const media = await getDocs(query(collection(db, 'siteMedia'), where('visibility', '==', 'public')));
        const assets = media.docs.map(row => ({ id: row.id, alt: row.data().alt }));
        res.set('Cache-Control', 'private, no-store').json({ revision, theme, assets });
    } catch (error) {
        console.error('Loading site design failed:', error.message);
        res.status(500).json({ error: 'Das Seitendesign konnte nicht geladen werden.' });
    }
});

router.put('/', async (req, res) => {
    try {
        if (Object.keys(req.body).some(key => !['revision', 'theme'].includes(key))) {
            return res.status(400).json({ error: 'Hier kann nur die Darstellung geändert werden.' });
        }
        const by = req.session.user.id;
        const result = await saveSiteDesign(req.body.revision, req.body.theme, by);
        await addAuditLog('SAVE_SITE_DESIGN', by, { revision: result.revision });
        res.set('Cache-Control', 'private, no-store').json(result);
    } catch (error) {
        if (error instanceof SitePageError) return res.status(error.status).json({ error: error.message });
        console.error('Saving site design failed:', error.message);
        res.status(500).json({ error: 'Das Seitendesign konnte nicht gespeichert werden.' });
    }
});

module.exports = router;
