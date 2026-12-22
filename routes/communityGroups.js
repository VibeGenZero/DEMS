/** Mounted on /api/user/groups behind requireAuth. */
const router = require('express').Router();
const { ProfileError } = require('../utils/communityProfile');
const { myGroups, groupDetails, membershipChange, saveGroup, inviteToEvent } = require('../utils/communityGroups');

function fail(err, res) {
    if (err instanceof ProfileError) return res.status(err.status).json({ error: err.message });
    console.error('Group request failed:', err);
    res.status(500).json({ error: 'Die Gruppe konnte nicht verarbeitet werden.' });
}

router.get('/', async (req, res) => {
    try {
        res.set('Cache-Control', 'private, no-store').json(await myGroups(req.session.user.id));
    } catch (err) {
        fail(err, res);
    }
});

router.post('/', async (req, res) => {
    try {
        res.status(201).json(await saveGroup(req.session.user.id, req.body));
    } catch (err) {
        fail(err, res);
    }
});

router.get('/:id', async (req, res) => {
    try {
        res.set('Cache-Control', 'private, no-store').json(await groupDetails(req.params.id, req.session.user));
    } catch (err) {
        fail(err, res);
    }
});

router.put('/:id', async (req, res) => {
    try {
        res.json(await saveGroup(req.session.user.id, req.body, req.params.id));
    } catch (err) {
        fail(err, res);
    }
});

router.post('/:id/membership', async (req, res) => {
    try {
        res.json(await membershipChange(req.params.id, req.session.user.id, req.body));
    } catch (err) {
        fail(err, res);
    }
});

router.post('/:id/events', async (req, res) => {
    try {
        res.json(await inviteToEvent(req.params.id, req.body.eventId, req.session.user));
    } catch (err) {
        fail(err, res);
    }
});

module.exports = router;
