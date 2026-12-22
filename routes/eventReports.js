/** Drafts never become visible through the ordinary event and archive endpoints. */
const express = require('express');
const { db, doc, getDoc, setDoc, getDocs, collection, query, where } = require('../firebaseAdmin');
const { requireAuth } = require('../middleware/auth');
const { withEventLock } = require('../utils/eventLock');
const { addAuditLog } = require('../utils/eventUtils');
const { eligibilityError } = require('../utils/eventRequirements');
const { isHiddenEvent } = require('../utils/eventListing');
const { normalizeReport, currentFeedback, reportReady } = require('../utils/eventReports');
const { SitePageError, withSiteLock, validate } = require('../utils/siteCommon');

const reportRef = id => doc(db, 'eventReports', id);
const router = express.Router();
const missing = res => res.status(404).json({ error: 'Dieser Rückblick ist nicht verfügbar.' });

async function publicMedia() {
    const rows = await getDocs(query(collection(db, 'siteMedia'), where('visibility', '==', 'public')));
    return rows.docs.filter(row => row.data().kind === 'gallery').map(row => ({ id: row.id, alt: row.data().alt }));
}

async function reportView(id, event, report, media) {
    return {
        id, title: event.title, startDate: event.startDate,
        summary: report.summary, rows: report.rows,
        gallery: report.gallery.map(image => media.find(row => row.id === image)).filter(Boolean),
        feedback: report.feedback ? await currentFeedback(id) : null
    };
}

async function available(user, event) {
    return reportReady(event) && (user.isAdmin || (!isHiddenEvent(event) && !(await eligibilityError(event, user))));
}

router.use(requireAuth, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/', async (req, res) => {
    try {
        const dates = [];
        const reports = await getDocs(collection(db, 'eventReports'));
        for (const report of reports.docs) {
            if (!report.data().published) continue;
            const event = (await getDoc(doc(db, 'events', report.id))).data();
            if (await available(req.session.user, event)) dates.push({ id: report.id, title: event.title, startDate: event.startDate });
        }
        res.json({ reports: dates.sort((a, b) => Date.parse(b.startDate) - Date.parse(a.startDate)) });
    } catch (error) {
        console.error('Event reports failed:', error);
        res.status(500).json({ error: 'Rückblicke konnten nicht geladen werden.' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const id = req.params.id;
        const event = (await getDoc(doc(db, 'events', id))).data();
        if (!await available(req.session.user, event)) return missing(res);
        const item = (await getDoc(reportRef(id))).data()?.published;
        if (!item) return missing(res);
        res.json(await reportView(id, event, item, await publicMedia()));
    } catch (error) {
        console.error('Event report failed:', error);
        res.status(500).json({ error: 'Rückblick konnte nicht geladen werden.' });
    }
});

function mountReports(management, managedEvent) {
    const path = '/:id/report';
    function handler(action) {
        return async (req, res) => {
            try {
                await withEventLock(req.params.id, async () => {
                    const target = await managedEvent(req, res, 'edit');
                    if (!target) return;
                    const { id, event } = target;
                    if (!reportReady(event) && action !== 'withdraw') {
                        return res.status(409).json({ error: 'Rückblicke sind erst nach Eventende verfügbar.' });
                    }
                    await withSiteLock('page', async () => {
                        const data = (await getDoc(reportRef(id))).data() || {};
                        const media = await publicMedia();
                        if (action !== 'read') {
                            if (action === 'draft') data.draft = normalizeReport(req.body);
                            if (action === 'publish' || action === 'draft') {
                                validate(data.draft, 'Speichere zuerst einen Entwurf.');
                                validate(data.draft.gallery.every(image => media.some(item => item.id === image)), 'Wähle freigegebene Galeriebilder.');
                                if (action === 'publish') data.published = data.draft;
                            }
                            if (action === 'withdraw') data.published = null;
                            await setDoc(reportRef(id), { ...data, updatedAt: new Date().toISOString() });
                            await addAuditLog('EVENT_REPORT_' + action.toUpperCase(), req.session.user.id, 'Event report ' + action, id);
                            if (action === 'withdraw') await require('../utils/discordDigests').withdrawReport(id);
                        }
                        const preview = data.draft ? await reportView(id, event, data.draft, media) : null;
                        res.json({ media, draft: data.draft || null, published: Boolean(data.published), preview });
                    });
                });
            } catch (error) {
                if (error instanceof SitePageError) return res.status(error.status).json({ error: error.message });
                console.error('Event report administration failed:', error);
                res.status(500).json({ error: 'Rückblick konnte nicht bearbeitet werden.' });
            }
        };
    }
    management.get(path, handler('read'));
    management.put(path, handler('draft'));
    management.post(path + '/publish', handler('publish'));
    management.delete(path + '/publish', handler('withdraw'));
}

module.exports = { router, mountReports };
