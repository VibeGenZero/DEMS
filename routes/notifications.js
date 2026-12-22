const express = require('express');
const { db, doc, getDoc, updateDoc } = require('../firebaseAdmin');
const { deliveryPatch, describeDelivery } = require('../utils/notificationDelivery');
const { CATEGORIES, PAGE_SIZE, isValidCursor, listNotifications, notificationTarget, changeNotifications } = require('../utils/inbox');

const router = express.Router();

// Mounted under /api/user/notifications behind requireAuth.
router.get('/', async (req, res) => {
    try {
        const { category, limit, before } = req.query;
        if (category !== undefined && !CATEGORIES.includes(category)) {
            return res.status(400).json({ error: 'Unbekannte Benachrichtigungskategorie.' });
        }
        if (limit !== undefined && (typeof limit !== 'string' || !/^[1-9]\d*$/.test(limit) || Number(limit) > PAGE_SIZE)) {
            return res.status(400).json({ error: `Wähle zwischen 1 und ${PAGE_SIZE} Benachrichtigungen.` });
        }
        if (before !== undefined && !isValidCursor(before)) {
            return res.status(400).json({ error: 'Ungültige Seitenmarkierung.' });
        }
        const result = await listNotifications(req.session.user.id, { category, limit: limit && Number(limit), before });
        res.set('Cache-Control', 'private, no-store').json(result);
    } catch (err) {
        console.error('Error loading inbox:', err);
        res.status(500).json({ error: 'Benachrichtigungen konnten nicht geladen werden.' });
    }
});

router.get('/settings', async (req, res) => {
    try {
        const profile = await getDoc(doc(db, 'users', req.session.user.id));
        if (!profile.exists()) return res.status(404).json({ error: 'Profil nicht gefunden.' });
        res.set('Cache-Control', 'private, no-store').json(describeDelivery(profile.data()));
    } catch (error) {
        console.error('Error loading delivery settings:', error);
        res.status(500).json({ error: 'Versandeinstellungen konnten nicht geladen werden.' });
    }
});

router.put('/settings', async (req, res) => {
    try {
        const ref = doc(db, 'users', req.session.user.id);
        const profile = await getDoc(ref);
        if (!profile.exists()) return res.status(404).json({ error: 'Profil nicht gefunden.' });
        const patch = deliveryPatch(req.body, profile.data());
        if (!patch) return res.status(400).json({ error: 'Prüfe die Kanäle, den Rhythmus und die Ruhezeiten.' });
        await updateDoc(ref, { ...patch, updatedAt: new Date().toISOString() });
        res.set('Cache-Control', 'private, no-store').json(describeDelivery(patch));
    } catch (error) {
        console.error('Error saving delivery settings:', error);
        res.status(500).json({ error: 'Versandeinstellungen konnten nicht gespeichert werden.' });
    }
});

router.get('/:id/target', async (req, res) => {
    try {
        const target = await notificationTarget(req.session.user, req.params.id);
        if (!target) return res.status(404).json({ error: 'Dieser Eintrag ist nicht mehr verfügbar oder für dich nicht sichtbar.' });
        res.set('Cache-Control', 'private, no-store').json(target);
    } catch (error) {
        console.error('Error opening inbox item:', error);
        res.status(500).json({ error: 'Ziel konnte nicht geladen werden.' });
    }
});

function change(action) {
    return async (req, res) => {
        try {
            const ids = req.params.id ? [req.params.id] : req.body.ids;
            if (!Array.isArray(ids) || !ids.length || ids.length > PAGE_SIZE) {
                return res.status(400).json({ error: `Wähle zwischen 1 und ${PAGE_SIZE} Benachrichtigungen aus.` });
            }
            const changed = await changeNotifications(req.session.user.id, ids, action);
            if (changed === null) return res.status(404).json({ error: 'Benachrichtigung nicht gefunden.' });
            res.json({ changed });
        } catch (err) {
            console.error('Error changing inbox:', err);
            res.status(500).json({ error: 'Benachrichtigungen konnten nicht geändert werden.' });
        }
    };
}

router.put('/read', change('read'));
router.put('/:id/read', change('read'));
router.delete('/', change('delete'));
router.delete('/:id', change('delete'));

module.exports = router;
