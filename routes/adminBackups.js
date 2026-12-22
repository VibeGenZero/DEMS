/** Recovery metadata only. Mounted below the existing admin-only guard. */
const router = require('express').Router();
const { safeEqual } = require('../middleware/auth');
const { backups } = require('../utils/backups');
const { addAuditLog } = require('../utils/eventUtils');

function endpoint(action, operation) {
    return async (req, res) => {
        try {
            res.set('Cache-Control', 'private, no-store');
            if (action && action !== 'CHECK_BACKUP' && !safeEqual(req.body.password, process.env.ADMIN_RESET_PASSWORD)) {
                return res.status(401).json({ error: 'Ungültiges Admin-Reset-Passwort.' });
            }
            const by = req.session.user.id;
            const service = backups();
            const result = await operation(service, req.body, by);
            if (action) await addAuditLog(action, by, {}, result?.id || (action === 'PREPARE_RECOVERY' ? req.body.id : null));
            res.json(await service.status());
        } catch (error) {
            if ([400, 404, 409, 422, 507].includes(error.status)) return res.status(error.status).json({ error: error.message });
            res.status(500).json({ error: 'Der Sicherungsvorgang konnte nicht abgeschlossen werden. Prüfe den lokalen Speicher.' });
        }
    };
}

router.get('/', endpoint(null, () => {}));
router.put('/', endpoint('UPDATE_BACKUP_SCHEDULE', (service, body) => service.configure(body.schedule)));
router.post('/', endpoint('CREATE_BACKUP', service => service.create()));
router.post('/verify', endpoint('CHECK_BACKUP', (service, body) => service.verify(body.id)));
router.post('/restore', endpoint('PREPARE_RECOVERY', (service, body, by) => service.prepare(body.id, by)));
router.delete('/restore', endpoint('CANCEL_RECOVERY', service => service.cancel()));

module.exports = router;
