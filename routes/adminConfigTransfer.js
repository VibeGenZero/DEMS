/** Mounted after requireAuth and requireAdmin in routes/admin.js. */
const router = require('express').Router();
const { safeEqual } = require('../middleware/auth');
const { addAuditLog } = require('../utils/eventUtils');
const { exportConfig, planConfigImport, applyConfigImport } = require('../utils/configTransfer');

router.use('/system/transfer', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/system/transfer', (_req, res) => {
    try {
        res.attachment('dems-einstellungen.json').json(exportConfig());
    } catch {
        res.status(500).json({ error: 'Der Export konnte nicht erstellt werden.' });
    }
});

router.post('/system/transfer/preview', async (req, res) => {
    try {
        res.json(await planConfigImport(req.body.file, { by: req.session.user.id }));
    } catch {
        res.status(500).json({ error: 'Die Konfiguration konnte nicht geprüft werden.' });
    }
});

router.put('/system/transfer', async (req, res) => {
    try {
        if (!safeEqual(req.body.password, process.env.ADMIN_RESET_PASSWORD)) {
            return res.status(401).json({ error: 'Ungültiges Admin-Reset-Passwort.' });
        }
        const by = req.session.user.id;
        const result = await applyConfigImport(req.body.file, req.body.ticket, { by });
        await addAuditLog('IMPORT_SETTINGS', by, { keys: result.changed });
        res.json({ changed: result.changed, restart: result.applies.has('restart') });
    } catch (error) {
        if ([400, 409].includes(error.status)) return res.status(error.status).json({ error: error.message });
        res.status(500).json({ error: 'Die Konfiguration konnte nicht gespeichert werden.' });
    }
});

module.exports = router;
