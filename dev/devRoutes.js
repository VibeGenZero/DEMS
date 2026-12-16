/**
 * Dev API behind the dev panel (mounted at /api/dev, dev mock mode only).
 *
 * Simulates service outages, sets a planned maintenance and resets the dev
 * database. Every persona may use it: the mock mode never runs in production.
 */
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { db, doc, getDoc, setDoc } = require('../firebaseAdmin');
const { serviceMonitor } = require('../utils/serviceStatus');
const { setSimulation, simulations } = require('./simulation');
const { resetAndSeed } = require('./seed');

const router = express.Router();
router.use(requireAuth);

const MAINTENANCE_FIELDS = ['plannedMaintenance', 'plannedMaintenanceStart', 'plannedMaintenanceEnd'];
const MINUTE_MS = 60 * 1000;

const maintenanceRef = () => doc(db, 'maintenanceSettings', 'config');

async function readMaintenance() {
    const snap = await getDoc(maintenanceRef());
    return snap.exists() ? snap.data() : {};
}

/** Write the planned maintenance fields, keep every other setting. */
async function writeMaintenance(fields) {
    const next = { ...(await readMaintenance()), ...fields, updatedAt: new Date().toISOString() };
    await setDoc(maintenanceRef(), next);
    return Object.fromEntries(MAINTENANCE_FIELDS.map(key => [key, next[key]]));
}

function latestRelease() {
    // Read on every call: updates.json changes with a release while nodemon keeps running
    const { releases = [] } = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'updates.json'), 'utf8'));
    return releases[0] || null;
}

/**
 * GET /api/dev/state — everything the dev panel shows
 */
router.get('/state', async (req, res) => {
    try {
        const maintenance = await readMaintenance();
        res.json({
            simulations: simulations(),
            services: serviceMonitor().adminSnapshot(),
            maintenance: {
                plannedMaintenance: !!maintenance.plannedMaintenance,
                plannedMaintenanceStart: maintenance.plannedMaintenanceStart || '',
                plannedMaintenanceEnd: maintenance.plannedMaintenanceEnd || ''
            },
            release: latestRelease()
        });
    } catch (err) {
        console.error('Dev state error:', err);
        res.status(500).json({ error: 'Der Dev-Zustand konnte nicht geladen werden.' });
    }
});

/**
 * POST /api/dev/services/check — run every check now (static path above /:id)
 */
router.post('/services/check', async (req, res) => {
    try {
        const monitor = serviceMonitor();
        await monitor.runChecks();
        res.json(monitor.adminSnapshot());
    } catch (err) {
        console.error('Dev service check error:', err);
        res.status(500).json({ error: 'Die Dienste konnten nicht geprüft werden.' });
    }
});

/**
 * PUT /api/dev/services/:id — body { state: 'ok' | 'degraded' | 'down' }
 */
router.put('/services/:id', async (req, res) => {
    try {
        try {
            setSimulation(req.params.id, req.body.state);
        } catch {
            return res.status(400).json({ error: 'Unbekannter Dienst oder Zustand.' });
        }
        const monitor = serviceMonitor();
        await monitor.runChecks();
        res.json(monitor.adminSnapshot());
    } catch (err) {
        console.error('Dev simulation error:', err);
        res.status(500).json({ error: 'Die Simulation konnte nicht gesetzt werden.' });
    }
});

/**
 * POST /api/dev/maintenance — body { startInMinutes ≥ 0, durationMinutes > 0 }
 */
router.post('/maintenance', async (req, res) => {
    try {
        const { startInMinutes, durationMinutes } = req.body;
        const valid = Number.isFinite(startInMinutes) && startInMinutes >= 0
            && Number.isFinite(durationMinutes) && durationMinutes > 0;
        if (!valid) return res.status(400).json({ error: 'Ungültige Minutenangabe.' });

        const start = new Date(Date.now() + startInMinutes * MINUTE_MS);
        const end = new Date(start.getTime() + durationMinutes * MINUTE_MS);
        res.json(await writeMaintenance({
            plannedMaintenance: true,
            plannedMaintenanceStart: start.toISOString(),
            plannedMaintenanceEnd: end.toISOString(),
            plannedMaintenanceText: ''
        }));
    } catch (err) {
        console.error('Dev maintenance error:', err);
        res.status(500).json({ error: 'Die Wartung konnte nicht gesetzt werden.' });
    }
});

/**
 * DELETE /api/dev/maintenance — planned maintenance off
 */
router.delete('/maintenance', async (req, res) => {
    try {
        res.json(await writeMaintenance({ plannedMaintenance: false }));
    } catch (err) {
        console.error('Dev maintenance error:', err);
        res.status(500).json({ error: 'Die Wartung konnte nicht beendet werden.' });
    }
});

/**
 * POST /api/dev/reset — wipe and reseed the dev database (sessions stay)
 */
router.post('/reset', async (req, res) => {
    try {
        res.json({ counts: await resetAndSeed() });
    } catch (err) {
        console.error('Dev reset error:', err);
        res.status(500).json({ error: 'Die Dev-Datenbank konnte nicht zurückgesetzt werden.' });
    }
});

module.exports = router;
