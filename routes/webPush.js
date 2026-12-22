/** Mounted after requireAuth, CSRF and the privacy gate. */
const router = require('express').Router();
const { registerDevice, removeDevice, pushStatus, resolvePush } = require('../utils/webPush');

router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/', async (req, res) => {
    try {
        res.json(await pushStatus(req.sessionID, req.session.user.id));
    } catch {
        res.status(500).json({ error: 'Der Push-Status konnte nicht geladen werden.' });
    }
});

router.put('/', async (req, res) => {
    try {
        const userId = req.session.user.id;
        if (!(await pushStatus(req.sessionID, userId)).enabled) {
            return res.status(503).json({ error: 'Browser-Push ist nicht eingerichtet.' });
        }
        if (Object.keys(req.body).length !== 1 || !await registerDevice(req.sessionID, userId, req.body.subscription)) {
            return res.status(400).json({ error: 'Das Push-Abonnement ist ungültig oder abgelaufen.' });
        }
        res.json({ active: true });
    } catch {
        res.status(500).json({ error: 'Browser-Push konnte nicht aktiviert werden.' });
    }
});

router.delete('/', async (req, res) => {
    try {
        await removeDevice(req.sessionID, req.session.user.id);
        res.json({ active: false });
    } catch {
        res.status(500).json({ error: 'Browser-Push konnte nicht deaktiviert werden.' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const result = await resolvePush(req.sessionID, req.session.user, req.params.id, req.get('X-DEMS-Device'));
        if (!result) return res.status(404).json({ error: 'Diese Nachricht ist nicht mehr verfügbar.' });
        res.json(result);
    } catch {
        res.status(500).json({ error: 'Diese Nachricht konnte nicht geprüft werden.' });
    }
});

module.exports = router;
