/** Handoff between the two official plugins and the core. Never copy a roster or a profile. */
const { db, doc, getDoc, getDocs, collection, writeBatch } = require('../firebaseAdmin');
const { buildSiteUrl } = require('../utils/eventUrl');
const { createKeyedLock } = require('../utils/keyedLock');
const { isMediaId, getMedia } = require('../utils/siteMedia');
const { collectionName } = require('./data');
const { validatePluginOrigin } = require('./coreHooks');
const { gameSourceId } = require('../utils/insights');

const withSource = createKeyedLock();
const GAMES = 'spielesuche';
const SUBMISSIONS = 'event-submissions';
const source = name => collectionName(GAMES, name);
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,90}$/.test(id);

function enabled() {
    try {
        const host = require('./index').pluginHost();
        return host?.isEnabled(GAMES) && host.officialIds().has(GAMES);
    } catch { return false; }
}

async function gameDraft(userId, ref) {
    if (!enabled() || !validId(ref) || !validId(userId)) return null;
    const game = (await getDoc(doc(db, source('games'), ref))).data();
    const row = game || (await getDoc(doc(db, source('eventSources'), ref))).data();
    if (!row || (game ? row.host : row.userId) !== userId) return null;
    const expires = game ? Date.parse(row.end) + 86400000 : Date.parse(row.until);
    if (!(expires > Date.now())) return null;
    if ((await getDoc(doc(db, source('bans'), userId))).exists()) return null;
    const image = isMediaId(row.bannerId) ? await getMedia(row.bannerId) : null;
    const bannerUrl = image?.visibility === 'public' && ['banner', 'gallery'].includes(image.kind)
        ? new URL('api/site/media/' + row.bannerId, buildSiteUrl('')).href : '';
    return { ref, prefill: {
        title: row.game, description: row.note || '', status: 'draft', category: 'Gamenight',
        startDate: row.start, endDate: row.end, maxParticipants: row.size, bannerUrl
    } };
}

/** One source lock spans both creation endpoints, including submission takeovers. */
async function withGameCreation(req, res, save) {
    const raw = req.body.pluginOrigin;
    if (!raw || (raw.plugin !== GAMES && raw.plugin !== SUBMISSIONS)) return save();
    const origin = validatePluginOrigin(raw).origin;
    if (!origin) return res.status(400).json({ error: 'Ungültige Plugin-Herkunft.' });
    const ref = gameSourceId(origin);
    if (ref === null) return save();
    return withSource(ref, async () => {
        let draft;
        if (origin.plugin === GAMES) draft = await gameDraft(req.session.user.id, ref);
        else if (validId(ref)) {
            const row = (await getDoc(doc(db, collectionName(SUBMISSIONS, 'submissions'), origin.ref))).data();
            if (row?.gameRef === ref && ['open', 'planning', 'accepted'].includes(row.status)) draft = { ref };
        }
        if (!draft) return res.status(403).json({ error: 'Die Spielrunde ist für diesen Entwurf nicht verfügbar.' });
        const events = await getDocs(collection(db, 'events'));
        if (events.docs.some(row => gameSourceId(row.data().origin) === ref)) {
            return res.status(409).json({ error: 'Für diese Runde gibt es bereits ein Event oder einen Entwurf.' });
        }
        return save(draft);
    });
}

async function completedGames() {
    if (!enabled()) return undefined;
    const rows = await getDocs(collection(db, source('metrics')));
    return rows.docs.map(row => ({ id: row.id, start: row.data().start }));
}

/** The live member.deleted handler cannot run in safe mode or while switched off.
 * Clean legacy cross-account fields without loading a disabled plugin. */
async function purgeInactiveGames(userId) {
    const records = async name => (await getDocs(collection(db, source(name)))).docs;
    const hosted = new Set();
    const edits = [];
    for (const row of await records('games')) {
        if (row.data().host !== userId) continue;
        hosted.add(row.id);
        edits.push([row.ref]);
    }
    if (hosted.size) {
        for (const row of await records('seats')) {
            if (hosted.has(row.data().gameId)) edits.push([row.ref]);
        }
    }
    for (const row of await records('votes')) {
        if (row.data().target === userId) edits.push([row.ref]);
    }
    for (const row of await records('squads')) {
        const { ids } = row.data();
        if (Array.isArray(ids) && ids.includes(userId)) edits.push([row.ref, { ids: ids.filter(id => id !== userId) }]);
    }
    for (const row of await records('history')) {
        const { players } = row.data();
        if (Array.isArray(players) && players.some(p => p?.userId === userId)) {
            edits.push([row.ref, { players: players.filter(p => p?.userId !== userId) }]);
        }
    }
    for (let i = 0; i < edits.length; i += 500) {
        const batch = writeBatch(db);
        for (const [ref, patch] of edits.slice(i, i + 500)) {
            if (patch) batch.update(ref, patch);
            else batch.delete(ref);
        }
        await batch.commit();
    }
}

module.exports = { gameDraft, withGameCreation, completedGames, purgeInactiveGames };
