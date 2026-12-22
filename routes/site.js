const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { getLoginBlockReason } = require('../middleware/maintenance');
const { privacyStateOf, GATE_ANSWER } = require('../middleware/privacy');
const { getPublishedSite, siteForViewer } = require('../utils/sitePages');
const { resolveSiteBlocks } = require('../utils/siteLive');
const { observeSite, siteVersion } = require('../utils/siteSignals');

const router = express.Router();
// A temporarily empty source can become visible again after a plugin is enabled.
const watchable = (page, user) => page.blocks.some(block =>
    ['events', 'countdown', 'stats', 'news', 'plugin'].includes(block.type) ||
    (block.type === 'games' && user?.isMember === true));

function showSite(members) {
    return async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        try {
            // Even a signed-in request for the guest page must never receive private content.
            const user = members ? req.session.user : null;
            if (await getLoginBlockReason(user?.isAdmin)) return res.json({ mode: 'classic', blocks: [] });
            // The global privacy gate tolerates a lookup error. Require a definite result here.
            if (user && (await privacyStateOf(req)).required) return res.status(403).json(GATE_ANSWER);
            const version = siteVersion();
            const page = siteForViewer(await getPublishedSite(), user);
            if (watchable(page, user)) res.set('X-Site-Events', version);
            res.json(await resolveSiteBlocks(page, user));
        } catch (err) {
            console.error('Error loading published site:', err);
            res.status(500).json({ error: 'Die Startseite konnte nicht geladen werden.' });
        }
    };
}

router.get('/', showSite(false));
router.get('/member', requireAuth, showSite(true));
router.get('/watch', async (req, res) => {
    try {
        if (!req.query.v || !req.accepts('text/event-stream')) return res.status(204).end();
        const viewer = req.session?.user;
        if (await getLoginBlockReason(viewer?.isAdmin)) return res.status(204).end();
        const page = siteForViewer(await getPublishedSite(), viewer);
        if (req.query.v === siteVersion() && !watchable(page, viewer)) return res.status(204).end();
        res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store', 'X-Accel-Buffering': 'no' });
        res.write('retry: 10000\n\n');
        const refresh = () => res.end('data: refresh\n\n');
        if (req.query.v !== siteVersion()) return refresh();
        const stop = observeSite(refresh);
        const pulse = setInterval(() => res.write(': keep-alive\n\n'), 25000);
        res.once('close', () => { stop(); clearInterval(pulse); });
    } catch (error) {
        console.error('MiniPage watch failed:', error.message);
        if (res.headersSent) return res.end();
        res.status(500).json({ error: 'Aktualisierungen konnten nicht geladen werden.' });
    }
});

module.exports = router;
