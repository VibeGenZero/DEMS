/** All personal drafts and directory entries require a signed-in member. */
const router = require('express').Router();
const { requireAuth } = require('../middleware/auth');
const { ProfileError, editProfile, profileBanners } = require('../utils/communityProfile');
const { listDirectory, directoryDetail } = require('../utils/memberDirectory');
const { listContacts, changeContact, requestContact } = require('../utils/communityContacts');

function fail(err, res) {
    if (err instanceof ProfileError) return res.status(err.status).json({ error: err.message });
    console.error('Community profile request failed:', err);
    res.status(500).json({ error: 'Das Profil konnte nicht verarbeitet werden.' });
}

router.get('/profile/banners', requireAuth, async (req, res) => {
    try {
        res.set('Cache-Control', 'private, no-store').json(await profileBanners());
    } catch (err) {
        fail(err, res);
    }
});

router.put('/profile', requireAuth, async (req, res) => {
    try {
        res.json(await editProfile(req.session.user.id, req.body));
    } catch (err) {
        fail(err, res);
    }
});

router.post('/profile/preview', requireAuth, async (req, res) => {
    try {
        res.json(await editProfile(req.session.user.id, req.body, true));
    } catch (err) {
        fail(err, res);
    }
});

router.get('/contacts', requireAuth, async (req, res) => {
    try {
        res.set('Cache-Control', 'private, no-store').json(await listContacts(req.session.user.id));
    } catch (err) {
        fail(err, res);
    }
});

router.post('/contacts', requireAuth, async (req, res) => {
    try {
        res.status(201).json(await requestContact(req.session.user.id, req.body.publicId));
    } catch (err) {
        fail(err, res);
    }
});

router.put('/contacts/:id', requireAuth, async (req, res) => {
    try {
        res.json(await changeContact(req.session.user.id, req.params.id, req.body.action));
    } catch (err) {
        fail(err, res);
    }
});

router.get('/directory', requireAuth, async (req, res) => {
    try {
        res.set('Cache-Control', 'private, no-store').json(await listDirectory(req.session.user.id, req.query));
    } catch (err) {
        fail(err, res);
    }
});

router.get('/directory/:publicId', requireAuth, async (req, res) => {
    try {
        res.set('Cache-Control', 'private, no-store').json(await directoryDetail(req.session.user, req.params.publicId));
    } catch (err) {
        fail(err, res);
    }
});

module.exports = router;
