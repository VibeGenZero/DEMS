/** Owner-only session projections. The device reference cannot be used to log in. */
const router = require('express').Router();
const { sharedSessionStore, sessionReference } = require('../utils/sessionStore');

router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/', async (req, res) => {
    try {
        const sessions = await sharedSessionStore().sessionsFor(req.session.user.id, req.sessionID);
        res.json({ sessions });
    } catch {
        res.status(500).json({ error: 'Deine Sitzungen konnten nicht abgerufen werden.' });
    }
});

router.delete('/:reference', async (req, res) => {
    try {
        const target = req.params.reference;
        const id = req.session.user.id;
        if (target !== 'others' && !/^[a-f0-9]{32}$/.test(target)) {
            return res.status(400).json({ error: 'Ungültige Geräteauswahl.' });
        }
        if (target === sessionReference(id, req.sessionID)) {
            return res.status(409).json({ error: 'Nutze „Abmelden“ für die aktuelle Sitzung.' });
        }
        await sharedSessionStore().revokeFor(id, req.sessionID, target);
        // Unknown, foreign and previously removed references have the same response.
        res.json({ success: true });
    } catch {
        res.status(500).json({ error: 'Die Abmeldung ist fehlgeschlagen.' });
    }
});

module.exports = router;
