/** Mounted behind requireAuth and requireAdmin in routes/admin.js. */
const router = require('express').Router();
const { setDoc } = require('../firebaseAdmin');
const { addAuditLog } = require('../utils/eventUtils');
const { directoryRef } = require('../utils/communityProfile');

router.put('/directory', async (req, res) => {
    try {
        const { enabled } = req.body;
        if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'Wähle einen gültigen Verzeichnisstatus.' });
        const updatedBy = req.session.user.id;
        await setDoc(directoryRef, { enabled, updatedBy, updatedAt: new Date().toISOString() });
        await addAuditLog('UPDATE_DIRECTORY', updatedBy, { enabled });
        res.json({ enabled });
    } catch (error) {
        console.error('Updating directory settings failed:', error);
        res.status(500).json({ error: 'Der Verzeichnisstatus konnte nicht gespeichert werden.' });
    }
});

module.exports = router;
