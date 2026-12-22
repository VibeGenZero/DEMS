/** Shared evaluation. Keep the existing admin API shape for external integrations. */
const { db, collection, getDocs } = require('../firebaseAdmin');
const { DEFAULT_RANGE, isValidRange, buildInsights } = require('../utils/insights');
const { isEventVisibleTo } = require('../utils/eventUtils');
const { completedGames } = require('../plugin-sdk/gameSources');

function insightsHandler({ compare = false } = {}) {
    return async (req, res) => {
        try {
            const range = req.query.range === undefined ? DEFAULT_RANGE : req.query.range;
            if (!isValidRange(range)) return res.status(400).json({ error: 'Ungültiger Zeitraum.' });
            const includeMembers = req.session.user.isAdmin === true;
            const [users, registrations, events, games] = await Promise.all([
                includeMembers ? getDocs(collection(db, 'users')) : null,
                getDocs(collection(db, 'registrations')), getDocs(collection(db, 'events')),
                compare ? completedGames().catch(() => undefined) : undefined
            ]);
            const eventsById = new Map(events.docs.map(row => [row.id, row.data()])
                .filter(([, event]) => isEventVisibleTo(req.session.user, event)));
            const report = buildInsights({
                range, includeMembers, eventsById, games, users: users?.docs.map(row => ({ ...row.data(), id: row.id })),
                registrations: registrations.docs.map(row => ({ ...row.data(), id: row.id })).filter(row => eventsById.has(row.eventId))
            });
            if (compare) return res.json(report);
            const { totals, members, categories } = report;
            res.json({ range, totals, members, categories, events: report.events });
        } catch (error) {
            console.error('Insights error:', error);
            res.status(500).json({ error: 'Fehler beim Laden der Auswertungen' });
        }
    };
}

module.exports = { insightsHandler };
