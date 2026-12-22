/**
 * Seeding of the dev mock database.
 *
 * Refuses to load outside the dev mock mode, so the dummy data can never be
 * written into - and a reset never wipe - a real database.
 */
const { IS_MOCK_MODE } = require('./mockMode');

if (!IS_MOCK_MODE) {
    throw new Error('dev/seed.js darf nur im Dev-Mock-Modus (DEV_MOCK=true) geladen werden.');
}

const { db, collection, doc, getDoc, getDocs, writeBatch } = require('../firebaseAdmin');

// Defense in depth: never seed or wipe anything but the local SQLite file
if (db.__type !== 'sqlite-db') {
    throw new Error('dev/seed.js darf nur die lokale SQLite-Datenbank befüllen, nicht PostgreSQL.');
}
const { buildSeedData, buildPluginSeedData, buildGameFinder, EVENT_BANNERS } = require('./seedData');
const { readSettings, writeSettings } = require('../plugin-sdk/state');
const { CHANNEL_ID } = require('./mockGuild');

async function seedGameChannels() {
    const current = await readSettings('spielesuche');
    if (!current.board || !current.panel) await writeSettings('spielesuche', {
        ...current, board: current.board || CHANNEL_ID.SPIELERSUCHEN, panel: current.panel || CHANNEL_ID.INTERFACE
    });
}

const { collectionName } = require('../plugin-sdk/data');
const { optionalPlugins } = require('../plugin-sdk/optional');

// Stored names of the plugin collections the seed writes (plugin:<id>:<coll>)
const PLUGIN_SEED_COLLECTIONS = Object.entries(buildPluginSeedData())
    .flatMap(([pluginId, collections]) => Object.keys(collections).map(coll => collectionName(pluginId, coll)));

/** Seed data and records that refer to the mock members, events or game rounds. */
const SEED_COLLECTIONS = [
    'events',
    'registrations',
    'users',
    'comments',
    'auditLogs',
    'polls',
    'pollVotes',
    'eventTemplates',
    'eventLibraries',
    'eventReports',
    'eventTeams',
    'discordDeliveries',
    'discordDigestSettings',
    'discordGroups',
    'discordGroupSetup',
    'notificationOutbox',
    'pushDevices',
    'pushQueue',
    'plugin:spielesuche:catalog',
    'botMessages',
    'botSettings',
    'permissionRoles',
    'automationRules',
    'automationRuns',
    'memberProfiles',
    'directorySettings',
    'communityPosts',
    'communityComments',
    'communityConfirmations',
    'communityReactions',
    'communityContacts',
    'communityGroups',
    'communityGroupEvents',
    'siteMedia',
    'siteMediaFiles',
    'sitePages',
    'siteHistory',
    'maintenanceSettings',
    'calendarFeeds',
    'notifications',
    ...PLUGIN_SEED_COLLECTIONS,
    'devMeta'
];

// Marker document -> its existence means the database was seeded
const MARKER_COLLECTION = 'devMeta';
const MARKER_ID = 'seed';
const PLUGIN_STATE_COLLECTION = 'pluginState';

/**
 * Queue the initial seed or backfill only Spielersuche on older mock databases.
 *
 * @param {Object} batch -> Result of writeBatch(db).
 * @param {Date} now -> Reference time of the seed.
 * @param {Object} [previous] -> Existing seed marker for a backfill.
 * @returns {Promise<Object>} -> Number of documents per collection (without the marker and the plugin state).
 */
async function addSeedToBatch(batch, now, previous) {
    const counts = {};
    const add = (name, documents) => {
        counts[name] = 0;
        for (const [id, data] of Object.entries(documents)) {
            batch.set(doc(db, name, id), data);
            counts[name]++;
        }
    };
    if (!previous) {
        for (const [name, documents] of Object.entries(buildSeedData(now))) add(name, documents);
    }
    const plugins = previous ? { spielesuche: buildGameFinder(now) } : buildPluginSeedData(now);
    for (const [pluginId, collections] of Object.entries(plugins)) {
        for (const [coll, documents] of Object.entries(collections)) add(collectionName(pluginId, coll), documents);
        await addPluginStateToBatch(batch, pluginId, Object.keys(collections), now);
    }
    batch.set(doc(db, MARKER_COLLECTION, MARKER_ID), {
        seededAt: now.toISOString(), ...previous, spielesucheSeededAt: now.toISOString(), rankingsSeededAt: now.toISOString()
    });
    return counts;
}

/**
 * Record the seeded collections in `pluginState/<id>` (merged, other fields
 * kept), so the account purge and the data wipe see the seeded documents.
 * Without a state yet the plugin is switched on, as the dev mock mode does
 * for official plugins (a state without `enabled` would leave it off).
 */
async function addPluginStateToBatch(batch, pluginId, collections, now) {
    const ref = doc(db, PLUGIN_STATE_COLLECTION, pluginId);
    const snap = await getDoc(ref);
    const current = snap.exists() ? snap.data() : { enabled: true, enabledAt: now.toISOString(), enabledBy: '' };
    const known = Array.isArray(current.collections) ? current.collections : [];
    batch.set(ref, { ...current, collections: [...new Set([...known, ...collections])] });
}

/**
 * Seed the database once, including a one-time upgrade for pre-Spielersuche seeds.
 *
 * @param {Date} [now] -> Reference time of the seed.
 * @returns {Promise<Object|null>} -> Counts per collection, null when nothing was written.
 */
async function seedIfEmpty(now = new Date()) {
    await seedGameChannels();
    const marker = await getDoc(doc(db, MARKER_COLLECTION, MARKER_ID));
    const previous = marker.exists() ? marker.data() : undefined;
    if (previous?.spielesucheSeededAt && !previous.rankingsSeededAt) {
        const batch = writeBatch(db);
        const examples = buildGameFinder(now);
        const names = ['stats', 'votes'];
        for (const name of names) {
            for (const [id, values] of Object.entries(examples[name])) {
                const ref = doc(db, collectionName('spielesuche', name), id);
                if (!(await getDoc(ref)).exists()) batch.set(ref, values);
            }
        }
        await addPluginStateToBatch(batch, 'spielesuche', names, now);
        batch.set(doc(db, MARKER_COLLECTION, MARKER_ID), { ...previous, rankingsSeededAt: now.toISOString() });
        await batch.commit();
    }
    if (previous?.spielesucheSeededAt) {
        console.log(`🌱 Dev-Daten vom ${previous.seededAt} vorhanden — neu anlegen (Termine auf jetzt): npm run dev:reset`);
        return null;
    }

    const batch = writeBatch(db);
    const counts = await addSeedToBatch(batch, now, previous);
    await batch.commit();
    console.log('🌱 Dev-Daten angelegt:', counts);
    return counts;
}

/**
 * Wipe every seed collection and write the seed again, in one transaction.
 *
 * @param {Date} [now] -> Reference time of the seed.
 * @returns {Promise<Object>} -> Counts per collection.
 */
async function resetAndSeed(now = new Date()) {
    await seedGameChannels();
    const batch = writeBatch(db);
    const names = new Set(SEED_COLLECTIONS);
    // Keep activation, settings and third-party data intact. Use only collections
    // recorded by the host for the bundled 4.x plugins, including disabled ones.
    for (const record of (await getDocs(collection(db, PLUGIN_STATE_COLLECTION))).docs) {
        if (!optionalPlugins.has(record.id)) continue;
        const { collections } = record.data();
        if (!Array.isArray(collections)) continue;
        for (const key of collections) {
            if (typeof key === 'string' && /^[a-z][a-zA-Z0-9]{0,31}$/.test(key)) names.add(collectionName(record.id, key));
        }
    }
    for (const name of names) {
        const snapshot = await getDocs(collection(db, name));
        snapshot.forEach(document => batch.delete(document.ref));
    }
    const counts = await addSeedToBatch(batch, now);
    await batch.commit();
    return counts;
}

/** Seed runs before listen(0). Resolve only port-zero placeholders in the local fixtures. */
async function resolveBannerPort(port) {
    const batch = writeBatch(db);
    let changed = false;
    for (const [id, name] of Object.entries(EVENT_BANNERS)) {
        const ref = doc(db, 'events', id);
        const path = '/dev-banners/' + name + '.svg';
        if ((await getDoc(ref)).data()?.bannerUrl === 'http://localhost:0' + path) {
            batch.update(ref, { bannerUrl: 'http://localhost:' + port + path });
            changed = true;
        }
    }
    if (changed) await batch.commit();
}

module.exports = { seedIfEmpty, resetAndSeed, resolveBannerPort, SEED_COLLECTIONS };
