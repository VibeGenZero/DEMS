const express = require('express');
const { db, doc, collection, query, where, getDocs, getDoc, setDoc } = require('../firebaseAdmin');
const { createKeyedLock } = require('../utils/keyedLock');
const { memberInterests } = require('../utils/communityProfile');
const { libraryVisible, updateLibrary, buildEventLibrary } = require('../utils/eventLibrary');
const { eligibilityError } = require('../utils/eventRequirements');
const router = express.Router();
const withLibraryLock = createKeyedLock();
const ref = user => doc(db, 'eventLibraries', user.id);
const eligible = async (event, user) => libraryVisible(event, user) && !(await eligibilityError(event, user));

router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/', async (req, res) => {
    try {
        const user = req.session.user;
        const [saved, rows, interests] = await Promise.all([
            getDoc(ref(user)), getDocs(query(collection(db, 'events'), where('status', '==', 'active'))),
            memberInterests(user.id)
        ]);
        const events = [];
        for (const row of rows.docs) {
            const event = { ...row.data(), id: row.id };
            if (await eligible(event, user)) events.push(event);
        }
        res.json(buildEventLibrary({ user, events, interests, library: saved.data(), sourceId: req.query.event }));
    } catch (error) {
        console.error('Event library read failed:', error);
        res.status(500).json({ error: 'Deine Merkliste konnte nicht geladen werden.' });
    }
});

function change(key, add) {
    return async (req, res) => {
        try {
            if (Object.keys(req.body).length) return res.status(400).json({ error: 'Keine weiteren Angaben erlaubt.' });
            const user = req.session.user;
            const id = req.params.id;
            const result = await withLibraryLock(user.id, async () => {
                if (add && !(await eligible((await getDoc(doc(db, 'events', id))).data(), user))) return null;
                const current = (await getDoc(ref(user))).data();
                const data = updateLibrary(current, key, id, add);
                if (add || current) await setDoc(ref(user), data);
                return { saved: Boolean(id && data.favorites.includes(id)) };
            });
            if (!result) return res.status(404).json({ error: 'Veranstaltung nicht gefunden.' });
            res.json(result);
        } catch (error) {
            console.error('Event library update failed:', error);
            res.status(500).json({ error: 'Deine Änderung konnte nicht gespeichert werden.' });
        }
    };
}

router.put('/favorites/:id', change('favorites', true));
router.put('/recent/:id', change('recent', true));
router.delete('/favorites/:id', change('favorites', false));
router.delete('/recent', change('recent', false));

module.exports = router;
