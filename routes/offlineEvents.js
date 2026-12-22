/** One bounded, private projection. The service worker never caches the API. */
const router = require('express').Router();
const { db, doc, getDoc } = require('../firebaseAdmin');
const { loadUserParticipations } = require('../utils/eventUtils');
const { isEventOver, isHiddenEvent } = require('../utils/eventListing');
const { setBrowserMarker } = require('../utils/sessionStore');
const states = ['accepted', 'pending', 'waitlisted', 'tentative', 'substitute', 'offered'];

// Match the browser's defense for older snapshots in offline-store.js.
function offlineTitle(text) {
    return text.slice(0, 200).replace(/\S+/gu, word =>
        /:\/{2}|www\.|^\/|[?&#][\w-]+=|#\w+\/|(?:^|[\[(])\/(?:api|auth|calendar)\//i.test(word) ? '[Link]' : word);
}

router.get('/', async (req, res) => {
    try {
        const now = new Date();
        const own = await loadUserParticipations(req.session.user.id);
        const eligible = own.filter(item => states.includes(item.status) && item.eventId);
        const distinct = new Set(eligible.map(row => row.eventId));
        const events = [];
        for (const id of distinct) {
            const event = (await getDoc(doc(db, 'events', id))).data();
            if (event?.status !== 'active' || isHiddenEvent(event) || !Number.isFinite(Date.parse(event.startDate)) || isEventOver(event, now)) continue;
            const ownStatus = eligible.find(row => row.eventId === id);
            events.push({
                title: offlineTitle(String(event.title || '')),
                startDate: new Date(event.startDate).toISOString(),
                endDate: Number.isFinite(Date.parse(event.endDate)) ? new Date(event.endDate).toISOString() : '',
                status: ownStatus.status
            });
        }
        const expires = Math.min(now.getTime() + 6 * 3600000, new Date(req.session.cookie.expires).getTime());
        setBrowserMarker(req, res);
        res.set('Cache-Control', 'private, no-store');
        res.json({
            asOf: now.toISOString(), expiresAt: new Date(expires).toISOString(),
            events: events.sort((a, b) => a.startDate.localeCompare(b.startDate)).slice(0, 30)
        });
    } catch {
        res.status(500).json({ error: 'Deine Termine konnten nicht für die Offline-Ansicht geladen werden.' });
    }
});

module.exports = router;
