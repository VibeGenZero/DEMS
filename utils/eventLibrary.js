/** Personal lists contain IDs only. Project live event data for every read. */
const { isEventOver, isHiddenEvent } = require('./eventListing');
const RECENT_LIMIT = 20;
const ids = value => Array.isArray(value) ? [...new Set(value.filter(id => typeof id === 'string'))] : [];

function discoverable(event, user, now = new Date()) {
    if (!event || event.status !== 'active' || isEventOver(event, now)) return false;
    return event.accessMode !== 'role-required' || !event.requiredRoles?.length
        || event.requiredRoles.some(role => user.roles?.includes(role));
}

function libraryVisible(event, user, now) {
    return discoverable(event, user, now) && !isHiddenEvent(event);
}

function updateLibrary(library = {}, key, id, add) {
    const data = { favorites: ids(library.favorites), recent: ids(library.recent) };
    data[key] = id ? data[key].filter(value => value !== id) : [];
    if (add) data[key].unshift(id);
    data.recent = data.recent.slice(0, RECENT_LIMIT);
    return data;
}

const normalize = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const chronological = (a, b) => (Date.parse(a.startDate) || Infinity) - (Date.parse(b.startDate) || Infinity)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function buildEventLibrary({ events, library = {}, user, sourceId, interests = [], now = new Date() }) {
    const visible = new Map();
    for (const event of events) {
        if (!libraryVisible(event, user, now)) continue;
        const { id, title, startDate, category } = event;
        visible.set(id, { id, title, startDate, category });
    }
    const source = visible.get(sourceId);
    const resolve = list => ids(list).map(id => visible.get(id)).filter(Boolean);
    const ranking = [];
    for (const event of visible.values()) {
        if (event === source) continue;
        const words = ' ' + normalize([event.title, event.category].join(' ')) + ' ';
        const hits = interests.filter(term => normalize(term) && words.includes(' ' + normalize(term) + ' '));
        const same = Boolean(interests.length && source?.category && normalize(event.category) === normalize(source.category));
        const reason = hits.length ? 'Deine Interessen · ' + hits.join(', ') : same ? 'Gleiche Kategorie · ' + source.category : 'Nächste Termine';
        ranking.push({ event: { ...event, reason }, score: hits.length * 2 + Number(same) });
    }
    ranking.sort((a, b) => b.score - a.score || chronological(a.event, b.event));
    return {
        favorites: resolve(library.favorites).sort(chronological),
        recent: resolve(library.recent).slice(0, RECENT_LIMIT),
        recommendations: ranking.slice(0, 6).map(item => item.event)
    };
}

module.exports = { RECENT_LIMIT, discoverable, libraryVisible, updateLibrary, buildEventLibrary };
