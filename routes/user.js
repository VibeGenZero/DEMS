const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { db, collection, doc, getDoc, getDocs, updateDoc, deleteDoc, query, where, orderBy, writeBatch } = require('../firebaseAdmin');
const { requireAuth } = require('../middleware/auth');
const { debugLog } = require('../utils/debugLog');
const { deleteUserPollVotes } = require('../utils/pollStore');
const { promoteFromWaitlist, toPublicEvent, loadEventRegistrations } = require('../utils/eventUtils');
const { notifyRegistrationsChanged } = require('../utils/announcementRefresh');
const { OCCUPYING_STATUSES, waitlistPositions } = require('../utils/capacity');
const { buildProfileEvents } = require('../utils/profileEvents');
const { loadDashboard } = require('../utils/dashboard');
const { dashboardPatch, dashboardSettings, loadDashboardSettings, dashboardRegistry,
    preserveDormantWidgets, memberSurfaces } = require('../utils/dashboardPreferences');
const { NOTIFICATION_KINDS, normalizeNotificationPrefs } = require('../utils/notificationPrefs');
const { commitAccountDeletion } = require('../utils/inbox');
const { currentPrivacyVersion } = require('../utils/privacyPolicy');
const { savePrivacyAcceptance } = require('../utils/userProfile');
const { getFeedOf, saveNewFeed, deleteFeed } = require('../utils/calendarFeedStore');
const { buildCalendarFeedUrls } = require('../utils/eventUrl');
const { pluginHost } = require('../plugin-sdk');
const { safeEmit } = require('../plugin-sdk/coreHooks');
const { profileSummary } = require('../utils/profileSummary');
const { ownerProfile } = require('../utils/communityProfile');
const { answerCommunityQuestion } = require('../ai/community');
const { AskRefusal } = require('../ai/memberAssistant');
const { isFeatureOn } = require('../ai/settings');

router.use('/offline-events', requireAuth, require('./offlineEvents'));
router.use('/sessions', requireAuth, require('./userSessions'));
router.use('/push', requireAuth, require('./webPush'));
router.use('/notifications', requireAuth, require('./notifications'));
router.use('/event-library', requireAuth, require('./eventLibrary'));

router.use(require('./communityProfile'));
router.use('/groups', requireAuth, require('./communityGroups'));

/**
 * POST /api/user/privacy/accept — { version }: the member accepts the current privacy policy (#138)
 */
router.post('/privacy/accept', requireAuth, async (req, res) => {
    try {
        const current = await currentPrivacyVersion();
        if (current === 0) return res.status(409).json({ error: 'Es gibt keine Datenschutzerklärung zum Akzeptieren.' });
        if (req.body.version !== current) {
            return res.status(409).json({ error: 'Es gibt eine neue Fassung der Datenschutzerklärung. Bitte lies sie und stimme erneut zu.', version: current });
        }
        const acceptedAt = await savePrivacyAcceptance(req.session.user.id, current);
        req.session.user.privacyAcceptedVersion = current;
        debugLog('privacy.accept', { userId: req.session.user.id, version: current });
        res.json({ success: true, version: current, acceptedAt });
    } catch (err) {
        console.error('Privacy accept error:', err);
        res.status(500).json({ error: 'Die Zustimmung konnte nicht gespeichert werden.' });
    }
});

/**
 * GET /api/user/registrations — Get all registrations for the logged-in user
 */
router.get('/registrations', requireAuth, async (req, res) => {
    try {
        const user = req.session.user;
        const regQ = query(
            collection(db, 'registrations'),
            where('userId', '==', user.id)
        );
        const regSnap = await getDocs(regQ);

        // Collect unique event IDs and batch-fetch them
        const eventIds = new Set();
        regSnap.docs.forEach(d => {
            if (d.data().eventId) eventIds.add(d.data().eventId);
        });

        // Batch-load events (avoid N+1 query problem)
        const eventMap = new Map();
        const eventIdArr = [...eventIds];
        // 'in' queries in batches of 30 ids (the old Firestore limit, kept for small queries)
        for (let i = 0; i < eventIdArr.length; i += 30) {
            const batch = eventIdArr.slice(i, i + 30);
            for (const eid of batch) {
                try {
                    const eventSnap = await getDoc(doc(db, 'events', eid));
                    if (eventSnap.exists()) {
                        eventMap.set(eid, toPublicEvent(eventSnap.id, eventSnap.data()));
                    }
                } catch { /* event may have been deleted */ }
            }
        }

        const registrations = regSnap.docs.map(regDoc => {
            const reg = regDoc.data();
            return {
                id: regDoc.id,
                ...reg,
                event: eventMap.get(reg.eventId) || null
            };
        });

        // Sort by createdAt desc
        registrations.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        res.json(registrations);
    } catch (err) {
        console.error('Error fetching user registrations:', err);
        res.status(500).json({ error: 'Fehler beim Laden der Registrierungen' });
    }
});

/** GET /api/user/dashboard — the member's next event, week and open tasks. */
router.get('/dashboard', requireAuth, async (req, res) => {
    try {
        const user = req.session.user;
        const [dashboard, extras] = await Promise.all([loadDashboard(user), memberSurfaces('dashboard', user)]);
        if (user.isMember && isFeatureOn('communityAssistant')) dashboard.communityAssistant = true;
        res.set('Cache-Control', 'private, no-store').json({ ...dashboard, ...extras });
    } catch (err) {
        console.error('Dashboard error:', err);
        res.status(500).json({ error: 'Die persönliche Übersicht konnte nicht geladen werden.' });
    }
});

router.post('/ask', requireAuth, async (req, res) => {
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
        if (Object.keys(req.body).some(key => !['scope', 'question'].includes(key))) {
            return res.status(400).json({ error: 'Bitte sende nur die Frage und den Bereich.' });
        }
        const { scope, question } = req.body;
        const answer = await answerCommunityQuestion({ scope, question, user: req.session.user, signal: controller.signal });
        if (!controller.signal.aborted) res.set('Cache-Control', 'private, no-store').json(answer);
    } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof AskRefusal) return res.status(error.status).json({ error: error.error });
        res.status(500).json({ error: 'Die Frage konnte nicht verarbeitet werden.' });
    }
});

router.get('/dashboard/settings', requireAuth, async (req, res) => {
    try {
        const settings = await loadDashboardSettings(req.session.user.id, dashboardRegistry(req.session.user));
        res.set('Cache-Control', 'private, no-store').json(settings);
    } catch (error) {
        console.error('Error fetching dashboard settings:', error);
        res.status(500).json({ error: 'Startseite konnte nicht geladen werden.' });
    }
});

router.put('/dashboard/settings', requireAuth, async (req, res) => {
    try {
        const { ids } = dashboardRegistry(req.session.user);
        const patch = dashboardPatch(req.body, ids);
        if (!patch) return res.status(400).json({ error: 'Ungültige Einstellungen für die Startseite.' });
        const ref = doc(db, 'users', req.session.user.id);
        const profile = await getDoc(ref);
        if (!profile.exists()) return res.status(404).json({ error: 'Profil nicht gefunden.' });
        const stored = req.body.reset === true ? patch : preserveDormantWidgets(profile.data(), patch, ids);
        await updateDoc(ref, { ...stored, updatedAt: new Date().toISOString() });
        res.json(dashboardSettings({ ...profile.data(), ...patch }, ids));
    } catch (error) {
        console.error('Error saving dashboard settings:', error);
        res.status(500).json({ error: 'Startseite konnte nicht gespeichert werden.' });
    }
});

/**
 * GET /api/user/profile — stats, badges and the member's events: `upcoming` and `history` (utils/profileEvents.js)
 */
router.get('/profile', requireAuth, async (req, res) => {
    try {
        const user = req.session.user;

        debugLog('user.getProfile', { userId: user.id });
        const { participations, eventsById, stats, badges } = await profileSummary(user.id);

        // ── Lists of the profile page ────────────────────────────
        // Place on the waitlist (W-05): one read per active event the member waits for; never for a guest place
        const waitlistPositionsById = new Map();
        for (const registration of participations) {
            if (registration.asGuest || registration.status !== 'waitlisted' || eventsById.get(registration.eventId)?.status !== 'active') continue;
            const position = waitlistPositions(await loadEventRegistrations(registration.eventId)).get(registration.id);
            if (position) waitlistPositionsById.set(registration.id, position);
        }
        const { upcoming, history } = buildProfileEvents(participations, eventsById, new Date(), waitlistPositionsById);

        res.json({
            user: {
                id: user.id,
                username: user.username,
                displayName: user.displayName,
                avatar: user.avatar
            },
            upcoming,
            history,
            stats,
            badges,
            community: await ownerProfile(user.id, badges),
            ...await memberSurfaces('profile', user),
            unlockedBadges: badges.filter(b => b.unlocked).length,
            totalBadges: badges.length
        });

    } catch (err) {
        console.error('Error fetching user profile:', err);
        res.status(500).json({ error: 'Fehler beim Laden des Profils' });
    }
});

/**
 * GET /api/users/search?q=... — Search registered users by name
 * Only returns users who accept invitations
 */
// Per member: typing a name searches on every key, but listing the whole member
// base by brute force should take a while (pentest recommendation)
const searchLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    keyGenerator: (req) => req.session.user.id,
    message: { error: 'Zu viele Suchanfragen. Bitte warte einen Moment.' },
    standardHeaders: true,
    legacyHeaders: false
});

router.get('/search', requireAuth, searchLimiter, async (req, res) => {
    try {
        const q = (req.query.q || '').toLowerCase().trim();
        if (!q || q.length < 2) {
            return res.json([]);
        }

        const snap = await getDocs(collection(db, 'users'));
        const currentUserId = req.session.user.id;
        const results = [];

        snap.forEach(docSnap => {
            const user = docSnap.data();
            // Skip self and users who disabled invitations
            if (user.id === currentUserId) return;
            if (user.acceptInvitations === false) return;

            const nameMatch = (user.displayName || '').toLowerCase().includes(q);
            const usernameMatch = (user.username || '').toLowerCase().includes(q);
            if (nameMatch || usernameMatch) {
                results.push({
                    id: user.id,
                    username: user.username,
                    displayName: user.displayName,
                    avatar: user.avatar
                });
            }
        });

        res.json(results.slice(0, 10));
    } catch (err) {
        console.error('User search error:', err);
        res.status(500).json({ error: 'Fehler bei der Suche' });
    }
});

/**
 * Settings as the API answers them: invitations and the DM choices (W-16), missing values on.
 *
 * @param {Object} [data] -> Stored users document.
 * @returns {{ acceptInvitations: boolean, notifications: Object }}
 */
function settingsOf(data = {}) {
    return { acceptInvitations: data.acceptInvitations !== false, notifications: normalizeNotificationPrefs(data.notifications) };
}

/**
 * GET /api/user/settings — Get current user's account settings
 */
router.get('/settings', requireAuth, async (req, res) => {
    try {
        const userSnap = await getDoc(doc(db, 'users', req.session.user.id));
        res.json(settingsOf(userSnap.exists() ? userSnap.data() : {}));
    } catch (err) {
        console.error('Error fetching user settings:', err);
        res.status(500).json({ error: 'Fehler beim Laden der Einstellungen' });
    }
});

/**
 * PUT /api/user/settings — Update account settings
 *
 * Changes only what the body sends as a boolean: `acceptInvitations` and the
 * DM kinds in `notifications` (W-16); everything else stays as stored.
 */
router.put('/settings', requireAuth, async (req, res) => {
    try {
        const userRef = doc(db, 'users', req.session.user.id);
        const userSnap = await getDoc(userRef);
        if (!userSnap.exists()) {
            return res.status(404).json({ error: 'User nicht gefunden' });
        }
        const stored = userSnap.data();
        const updated = { updatedAt: new Date().toISOString() };
        if (typeof req.body.acceptInvitations === 'boolean') updated.acceptInvitations = req.body.acceptInvitations;
        const sent = req.body.notifications && typeof req.body.notifications === 'object' ? req.body.notifications : {};
        const choices = NOTIFICATION_KINDS.filter(kind => typeof sent[kind] === 'boolean');
        if (choices.length > 0) {
            updated.notifications = { ...normalizeNotificationPrefs(stored.notifications), ...Object.fromEntries(choices.map(kind => [kind, sent[kind]])) };
        }
        await updateDoc(userRef, updated);
        res.json(settingsOf({ ...stored, ...updated }));
    } catch (err) {
        console.error('Error updating user settings:', err);
        res.status(500).json({ error: 'Fehler beim Speichern der Einstellungen' });
    }
});

/**
 * The member's calendar subscription as the profile shows it.
 *
 * @param {Object|null} feed -> Stored feed (utils/calendarFeedStore.js).
 * @returns {Object} -> `{ enabled: false }` or `{ enabled: true, url, webcalUrl, googleUrl, createdAt }`.
 */
function calendarAnswer(feed) {
    if (!feed) return { enabled: false };
    return { enabled: true, ...buildCalendarFeedUrls(feed.token), createdAt: feed.createdAt };
}

/**
 * GET /api/user/calendar — The own calendar subscription (link shown again on every visit)
 */
router.get('/calendar', requireAuth, async (req, res) => {
    try {
        res.json(calendarAnswer(await getFeedOf(req.session.user.id)));
    } catch (err) {
        console.error('Error loading calendar feed:', err);
        res.status(500).json({ error: 'Fehler beim Laden des Kalender-Abos' });
    }
});

/**
 * POST /api/user/calendar — Set up the subscription, or renew it: a new
 * secret every time, the old link stops working at once
 */
router.post('/calendar', requireAuth, async (req, res) => {
    try {
        res.json(calendarAnswer(await saveNewFeed(req.session.user.id)));
    } catch (err) {
        console.error('Error saving calendar feed:', err);
        res.status(500).json({ error: 'Fehler beim Einrichten des Kalender-Abos' });
    }
});

/**
 * DELETE /api/user/calendar — End the subscription; the link answers 404 afterwards
 */
router.delete('/calendar', requireAuth, async (req, res) => {
    try {
        await deleteFeed(req.session.user.id);
        res.json({ enabled: false });
    } catch (err) {
        console.error('Error deleting calendar feed:', err);
        res.status(500).json({ error: 'Fehler beim Beenden des Kalender-Abos' });
    }
});

/**
 * DELETE /api/user/account — Delete user account and all registrations,
 * poll votes and plugin documents of the member, then emit `member.deleted`
 */
router.delete('/account', requireAuth, async (req, res) => {
    try {
        const userId = req.session.user.id;
        const batch = writeBatch(db);

        // Delete all registrations
        const regQ = query(collection(db, 'registrations'), where('userId', '==', userId));
        const regSnap = await getDocs(regQ);
        const touchedEventIds = new Set();
        const freedEventIds = new Set();
        regSnap.forEach(regDoc => {
            const registration = regDoc.data();
            batch.delete(regDoc.ref);
            touchedEventIds.add(registration.eventId);
            if (OCCUPYING_STATUSES.includes(registration.status)) freedEventIds.add(registration.eventId);
        });

        // Delete user document and the calendar subscription (its link stops working)
        batch.delete(doc(db, 'users', userId));
        batch.delete(doc(db, 'memberProfiles', userId));
        batch.delete(doc(db, 'eventLibraries', userId));
        await require('../utils/postInteractions').erasePostInteractions(userId, batch);
        await require('../utils/contactStore').deleteContacts(userId, batch);
        await require('../utils/communityGroups').removeGroupAccount(userId, batch);
        batch.delete(doc(db, 'calendarFeeds', userId));
        await commitAccountDeletion(userId, batch);

        // Freed places go to the waitlist; announcements show the new numbers
        for (const eventId of touchedEventIds) {
            try {
                if (freedEventIds.has(eventId)) {
                    const eventSnap = await getDoc(doc(db, 'events', eventId));
                    if (eventSnap.exists()) await promoteFromWaitlist(eventId, eventSnap.data());
                }
                notifyRegistrationsChanged(eventId);
            } catch (followUpErr) {
                console.error('Follow-up after account deletion failed:', followUpErr.message);
            }
        }

        // Votes of date polls belong to the account as well
        try {
            await deleteUserPollVotes(userId);
        } catch (pollErr) {
            console.error('Deleting poll votes failed:', pollErr.message);
        }

        // Plugin documents with the member's userId, in every plugin (on, off or orphaned)
        try {
            await pluginHost().purgeUser(userId);
        } catch (pluginErr) {
            console.error('Deleting plugin data failed:', pluginErr.message);
        }
        // Lets plugins clean up the rest; safeEmit never throws
        safeEmit('member.deleted', { userId });

        // End all logins, including dormant devices which could otherwise repopulate the account.
        await require('../utils/sessionStore').sharedSessionStore().revokeFor(userId, req.sessionID, 'others');
        req.session.destroy(() => {
            res.clearCookie('dems-browser');
            res.clearCookie('connect.sid');
            res.clearCookie('XSRF-TOKEN');
            res.json({ success: true });
        });
    } catch (err) {
        console.error('Error deleting account:', err);
        res.status(500).json({ error: 'Fehler beim Löschen des Accounts' });
    }
});

module.exports = router;
