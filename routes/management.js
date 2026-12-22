/** Staff routes sit outside the admin-only router and apply task-specific guards. */
const express = require('express');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { insightsHandler } = require('./insights');
const { managementAccess } = require('../utils/management');

const router = express.Router();
router.use(requireAuth);
router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/access', async (req, res) => {
    try {
        const access = await managementAccess(req.session.user);
        if (!access.areas.length) return res.status(403).json({ error: 'Keine Aufgaben in der Verwaltung freigeschaltet.' });
        res.json(access);
    } catch (error) {
        console.error('Management access failed:', error);
        res.status(500).json({ error: 'Die Berechtigungen konnten nicht geprüft werden.' });
    }
});

router.use(require('./managementTasks'));
router.get('/insights', requirePermission('insights.read'), insightsHandler({ compare: true }));

module.exports = router;
