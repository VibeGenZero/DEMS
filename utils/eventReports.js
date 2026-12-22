const { eventEndTime } = require('./eventListing');
const { validate } = require('./siteCommon');

function reportReady(event, now = new Date()) {
    if (!event || !['active', 'archived'].includes(event.status)) return false;
    const end = eventEndTime(event);
    return Boolean(end && end <= now);
}

function normalizeReport(input) {
    const { summary = '', rows = [], gallery = [], feedback = false } = input;
    validate(Object.keys(input).every(key => ['summary', 'rows', 'gallery', 'feedback'].includes(key))
        && typeof summary === 'string' && summary.length <= 5000 && typeof feedback === 'boolean'
        && Array.isArray(rows) && rows.length <= 150 && Array.isArray(gallery) && gallery.length <= 12
        && new Set(gallery).size === gallery.length && gallery.every(id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)),
    'Prüfe die Zusammenfassung, Bilder und Ergebnisse.');
    validate(summary.trim() || rows.length || gallery.length, 'Ergänze einen Text, ein Bild oder ein Ergebnis.');
    const results = rows.map(row => {
        validate(Number.isInteger(row?.rank) && row.rank > 0 && row.rank <= 10000 && typeof row.name === 'string'
            && row.name.trim() && row.name.length <= 100 && (row.value === undefined || (typeof row.value === 'string' && row.value.length <= 100))
            && Object.keys(row).every(key => ['rank', 'name', 'value'].includes(key)), 'Prüfe Platzierung, Anzeigename und Wert.');
        return { rank: row.rank, name: row.name.trim(), value: row.value?.trim() || '' };
    });
    return { summary: summary.trim(), rows: results.sort((a, b) => a.rank - b.rank), gallery, feedback };
}

function feedbackAggregate(answers) {
    const ratings = answers.filter(item => Number.isInteger(item.rating) && item.rating >= 1 && item.rating <= 5);
    if (ratings.length < 3) return null;
    const { count, average } = require('../plugins/event-feedback/rules').summarize(ratings);
    return { count, average };
}

async function currentFeedback(eventId) {
    try {
        if (!require('../plugin-sdk').pluginHost().isEnabled('event-feedback')) return null;
        const answers = await require('../plugin-sdk/data').createDataApi('event-feedback', {}).where('answers', 'eventId', '==', eventId);
        return feedbackAggregate(answers);
    } catch { return null; }
}

module.exports = { normalizeReport, feedbackAggregate, currentFeedback, reportReady };
