const router = require('express').Router();
const { requireAuth } = require('../middleware/auth');
const { managementTasks, decideApplications } = require('../utils/managementTasks');
const { BULK_ACTIONS, MAX_BULK_IDS } = require('../utils/bulkRegistrations');

const forbidden = res => res.status(403).json({ error: 'Keine Berechtigung für diese Aufgaben.' });

router.get('/tasks', requireAuth, async (req, res) => {
    try {
        const tasks = await managementTasks(req.session.user);
        if (!tasks) return forbidden(res);
        res.json(tasks);
    } catch (error) {
        console.error('Management tasks failed:', error);
        res.status(500).json({ error: 'Die Aufgaben konnten nicht geladen werden.' });
    }
});

router.post('/tasks/:id', requireAuth, async (req, res) => {
    try {
        const { ids, action } = req.body;
        if (Object.keys(req.body).some(key => !['action', 'ids'].includes(key)) ||
            typeof action !== 'string' || !Object.hasOwn(BULK_ACTIONS, action) || !Array.isArray(ids) ||
            !ids.length || ids.length > MAX_BULK_IDS || ids.some(id => typeof id !== 'string' || !id || id.includes('/')) ||
            new Set(ids).size !== ids.length) {
            return res.status(400).json({ error: `Wähle eine Aktion und 1 bis ${MAX_BULK_IDS} Anmeldungen aus.` });
        }
        const result = await decideApplications(req.session.user, req.params.id, ids, action);
        if (result.code === 'forbidden') return forbidden(res);
        if (result.code === 'ineligible') return res.status(409).json({ error: result.error });
        if (!result.ok) return res.status(409).json({ error: 'Die Auswahl hat sich inzwischen geändert. Bitte prüfe die offenen Anmeldungen erneut.' });
        res.json({ changed: result.results?.length ?? 1, full: result.full || 0, skipped: result.skipped || 0, warning: result.warning || null });
    } catch (error) {
        console.error('Management decision failed:', error);
        res.status(500).json({ error: 'Die Entscheidung konnte nicht gespeichert werden.' });
    }
});

module.exports = router;
