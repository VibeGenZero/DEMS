/** Live MiniPage projections. Never return event, poll, game or member documents. */
const { eventEndTime, parseDate, isHiddenEvent } = require('./eventListing');
const { buildEventUrl, buildPollUrl } = require('./eventUrl');
const { isBannerPath } = require('./bannerStore');
const { canVote, isPollOpen, POLL_STATUS } = require('./pollService');
const { refreshSiteAt } = require('./siteSignals');

const liveTypes = ['events', 'countdown', 'stats', 'polls', 'games', 'news', 'plugin'];
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);

function validSitePreview(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
        typeof value.enabled === 'boolean' &&
        (value.text === undefined || (typeof value.text === 'string' && value.text.length <= 320)) &&
        (value.includeBanner === undefined || typeof value.includeBanner === 'boolean');
}

function normalizeSitePreview(value) {
    if (!validSitePreview(value)) return { enabled: false };
    return { enabled: value.enabled, text: (value.text || '').trim(), includeBanner: value.includeBanner === true };
}

function previewEvents(events, now, artwork) {
    const cards = [];
    for (const event of events) {
        if (event.status !== 'active' || isHiddenEvent(event) || !validId(event.id) || !event.title || typeof event.title !== 'string') continue;
        const preview = normalizeSitePreview(event.sitePreview);
        if (!preview.enabled) continue;
        const start = parseDate(event.startDate);
        const end = eventEndTime(event);
        if (!start || !end || end <= now) continue;
        const card = { title: event.title, startDate: start.toISOString(), text: preview.text,
            target: new URL(buildEventUrl(event.id)).hash };
        if (preview.includeBanner && isBannerPath(event.bannerUrl)) card.bannerUrl = event.bannerUrl;
        else if (preview.includeBanner && artwork?.has(event.bannerUrl)) card.image = artwork.get(event.bannerUrl);
        cards.push(card);
    }
    return cards.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.target.localeCompare(b.target));
}

async function records(name, status) {
    const { db, collection, query, where, getDocs } = require('../firebaseAdmin');
    const ref = collection(db, name);
    const snapshot = await getDocs(status ? query(ref, where('status', '==', status)) : ref);
    return snapshot.docs.map(entry => ({ ...entry.data(), id: entry.id }));
}

async function openGames(user, now, host) {
    if (!host?.isEnabled('spielesuche')) return [];
    const { db, doc, getDoc } = require('../firebaseAdmin');
    if ((await getDoc(doc(db, 'plugin:spielesuche:bans', user.id))).exists()) return [];
    const [games, seats] = await Promise.all(['games', 'seats'].map(name => records('plugin:spielesuche:' + name)));
    const groups = new Map();
    for (const seat of seats) {
        if (!groups.has(seat.gameId)) groups.set(seat.gameId, new Set());
        groups.get(seat.gameId).add(seat.userId);
    }
    return games.filter(game => {
        const members = groups.get(game.id);
        return members?.has(game.host) && members.size < game.size && Date.parse(game.end) > now && typeof game.game === 'string';
    }).map(game => ({ title: game.game, target: '#p/spielesuche' }));
}

async function openPolls(user, now) {
    const polls = await records('polls', POLL_STATUS.OPEN);
    return polls.filter(poll => validId(poll.id) && isPollOpen(poll, now) && canVote(poll, user.roles))
        .map(poll => ({ title: poll.title, target: new URL(buildPollUrl(poll.id)).hash }));
}

// Memoization is request-local: revocation, cancellations and changes to roles are effective on the next read.
async function resolveSiteBlocks(page, user, { now = new Date(), host, editor = false } = {}) {
    const viewer = user?.isMember === true && user.id ? user : null;
    const cache = {};
    async function populate({ type, settings }) {
        const limit = settings.limit ?? 4;
        if (type === 'plugin') {
            const active = host === undefined ? require('../plugin-sdk').pluginHost() : host;
            const blocks = cache.plugins ??= active?.publicBlocks?.() || [];
            if (editor) return blocks;
            const selected = blocks.find(row => row.pluginId === settings.pluginId && row.blockId === settings.blockId);
            if (!selected) return [];
            const { title, text, items } = selected;
            return [{ title, text, ...(items ? { items } : {}) }];
        }
        if (type === 'polls') return viewer ? (await (cache.polls ??= openPolls(viewer, now))).slice(0, limit) : [];
        if (type === 'games') {
            if (!viewer) return [];
            const active = host === undefined ? require('../plugin-sdk').pluginHost() : host;
            return (await (cache.games ??= openGames(viewer, now, active))).slice(0, limit);
        }
        if (type === 'news') {
            const cards = await (cache.news ??= require('./communityPosts').publicNewsCards(10));
            return cards.slice(0, limit);
        }
        const events = await (cache.events ??= records('events', 'active').then(async rows => {
            for (const row of rows) {
                if (isHiddenEvent(row) || row.sitePreview?.enabled !== true) continue;
                refreshSiteAt(parseDate(row.startDate)?.getTime());
                refreshSiteAt(eventEndTime(row)?.getTime());
            }
            const artwork = await require('./siteMedia').eventArtwork(rows).catch(() => undefined);
            return previewEvents(rows, now, artwork);
        }));
        const future = events.filter(card => Date.parse(card.startDate) > now);
        if (type === 'stats') return events.length ? { upcoming: future.length, running: events.length - future.length } : [];
        if (type === 'countdown') return future.slice(0, 1);
        return events.slice(0, limit);
    }
    const blocks = await Promise.all(page.blocks.map(async block => {
        if (!liveTypes.includes(block.type)) return block;
        try {
            const data = await populate(block);
            if (Array.isArray(data) && !data.length) return null;
            return { ...block, settings: Array.isArray(data) ? { items: data } : data };
        } catch (error) {
            console.warn('MiniPage source unavailable:', block.type, error.name);
            return null;
        }
    }));
    return { ...page, blocks: blocks.filter(Boolean) };
}

module.exports = { validSitePreview, normalizeSitePreview, previewEvents, liveTypes, resolveSiteBlocks, openGames };
