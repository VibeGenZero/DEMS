const router = require('express').Router();
const { db, collection, getDocs } = require('../firebaseAdmin');
const { searchAudit, auditCsv } = require('../utils/auditView');
const { storageMonitor } = require('../utils/storageMonitor');
const { serviceMonitor } = require('../utils/serviceStatus');

async function load(params, exportAll) {
    const snapshot = await getDocs(collection(db, 'auditLogs'));
    return searchAudit(snapshot.docs.map(row => ({ ...row.data(), id: row.id })), params, exportAll);
}

router.get('/audit-log', async (req, res) => {
    try {
        res.set('Cache-Control', 'private, no-store').json(await load(req.query, false));
    } catch (error) {
        if (error instanceof RangeError) return res.status(400).json({ error: 'Ungültiger Filter oder Zeitraum.' });
        res.status(500).json({ error: 'Das Protokoll konnte nicht geladen werden.' });
    }
});

router.get('/audit-log/export', async (req, res) => {
    try {
        const { data } = await load(req.query, true);
        res.set('Cache-Control', 'private, no-store').attachment('aktivitaeten.csv').type('text/csv').send(auditCsv(data));
    } catch (error) {
        if (error instanceof RangeError) return res.status(400).json({ error: 'Ungültiger Filter oder Zeitraum.' });
        res.status(500).json({ error: 'Das Protokoll konnte nicht exportiert werden.' });
    }
});

router.get('/system/diagnostics', (req, res) => {
    try {
        res.set('Cache-Control', 'private, no-store').json({
            storage: storageMonitor.snapshot(), services: serviceMonitor().diagnostics()
        });
    } catch {
        res.status(500).json({ error: 'Die Systemdiagnose konnte nicht geladen werden.' });
    }
});

module.exports = router;
