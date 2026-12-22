const express = require('express');
const { requirePermission } = require('../middleware/auth');
const { getEffectivePermissions } = require('../utils/permissions');
const { uploadBody } = require('../middleware/mediaUpload');
const { addAuditLog } = require('../utils/eventUtils');
const { SitePageError } = require('../utils/siteCommon');
const { getMedia, listMedia, mediaFile, storeMedia, deleteMedia, setMediaVisibility } = require('../utils/siteMedia');

const router = express.Router();
const canEdit = requirePermission('site.edit');

router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

function fail(res, err) {
    if (err instanceof SitePageError) return res.status(err.status).json({ error: err.message });
    console.error('Media library error:', err.message);
    res.status(500).json({ error: 'Fehler beim Zugriff auf die Medienbibliothek.' });
}

router.get('/', canEdit, async (req, res) => {
    try {
        res.json(await listMedia());
    } catch (err) {
        fail(res, err);
    }
});

router.post('/', canEdit, uploadBody, async (req, res) => {
    try {
        const owner = req.session.user.id;
        const item = await storeMedia(req.body, {
            alt: decodeURIComponent(req.get('X-Media-Alt') || ''),
            visibility: req.get('X-Media-Visibility') || 'private',
            kind: req.get('X-Media-Kind')
        }, owner);
        await addAuditLog('UPLOAD_SITE_MEDIA', owner, { kind: item.kind, visibility: item.visibility }, item.id);
        res.status(201).json(item);
    } catch (err) {
        if (err instanceof URIError) return res.status(400).json({ error: 'Ungültiger Alternativtext.' });
        fail(res, err);
    }
});

function download(preview) {
    return async (req, res) => {
        try {
            const id = req.params.id;
            const item = await getMedia(id);
            const missing = () => res.status(404).json({ error: 'Bild nicht gefunden.' });
            if (!item) return missing();
            if (item.visibility !== 'public' && !(await getEffectivePermissions(req.session?.user)).includes('site.edit')) {
                return missing();
            }
            const bytes = await mediaFile(id, preview);
            if (!bytes) return missing();
            res.type('image/webp').send(bytes);
        } catch (err) {
            fail(res, err);
        }
    };
}

router.get('/:id', download(false));
router.get('/:id/preview', download(true));

router.put('/:id', canEdit, async (req, res) => {
    try {
        const result = await setMediaVisibility(req.params.id, req.body.visibility);
        await addAuditLog('CHANGE_SITE_MEDIA_VISIBILITY', req.session.user.id, { visibility: result.visibility }, result.id);
        res.json(result);
    } catch (err) {
        fail(res, err);
    }
});

router.delete('/:id', canEdit, async (req, res) => {
    try {
        const result = await deleteMedia(req.params.id);
        await addAuditLog('DELETE_SITE_MEDIA', req.session.user.id, {}, req.params.id);
        res.json(result);
    } catch (err) {
        fail(res, err);
    }
});

module.exports = router;
