/**
 * Entry point of `npm run dev:volume`: adds bulk data for load tests to the
 * dev mock database (dev/volumeData.js). Works while the dev server is
 * running (SQLite in WAL mode); `npm run dev:reset` removes it again.
 *
 *   npm run dev:volume                                    # 200 events × 40 registrations, 1000 accounts
 *   npm run dev:volume -- --events 1000 --per-event 80 --users 3000 --comments 5
 */
process.env.DEV_MOCK = 'true';
require('./mockMode');

const { db, collection, doc, getDocs, writeBatch } = require('../firebaseAdmin');
const { buildVolumeData } = require('./volumeData');

// Defense in depth, like dev/seed.js: only the local SQLite file
if (db.__type !== 'sqlite-db') {
    throw new Error('dev/volume.js darf nur die lokale SQLite-Datenbank befüllen, nicht PostgreSQL.');
}

// Documents per transaction: large enough to be fast, small enough to keep the server answering
const BATCH_SIZE = 500;

/**
 * Write the volume documents. Profiles of load accounts that already exist
 * stay as they are: a login or the app may have stored more in them (privacy
 * consent, notification settings), which a fresh profile would drop.
 *
 * @param {Object} [options] -> Options of buildVolumeData().
 * @returns {Promise<Object>} -> Written documents per collection.
 */
async function addVolume(options = {}) {
    const data = buildVolumeData(options);
    const existingUsers = new Set((await getDocs(collection(db, 'users'))).docs.map(snap => snap.id));
    const counts = {};
    for (const [name, documents] of Object.entries(data)) {
        const entries = Object.entries(documents).filter(([id]) => name !== 'users' || !existingUsers.has(id));
        counts[name] = entries.length;
        for (let start = 0; start < entries.length; start += BATCH_SIZE) {
            const batch = writeBatch(db);
            for (const [id, fields] of entries.slice(start, start + BATCH_SIZE)) {
                batch.set(doc(db, name, id), fields);
            }
            await batch.commit();
        }
    }
    return counts;
}

/**
 * Options from command-line flags like `--events 500 --per-event 60`.
 *
 * @param {string[]} args -> process.argv without node and script.
 * @returns {Object} -> Options of buildVolumeData().
 */
function parseArgs(args) {
    const names = { '--events': 'events', '--per-event': 'perEvent', '--users': 'users', '--comments': 'commentsPerEvent' };
    const options = {};
    for (let i = 0; i < args.length; i += 2) {
        const name = names[args[i]];
        if (!name) throw new Error(`Unbekannte Option ${args[i]}. Erlaubt: ${Object.keys(names).join(', ')}`);
        options[name] = Number(args[i + 1]);
    }
    return options;
}

if (require.main === module) {
    Promise.resolve()
        .then(() => addVolume(parseArgs(process.argv.slice(2))))
        .then((counts) => {
            console.log('✅ Lasttest-Daten geschrieben:', counts);
            console.log('   Entfernen: npm run dev:reset');
        })
        .catch((err) => {
            console.error('❌ Lasttest-Daten fehlgeschlagen:', err.message);
            process.exit(1);
        });
}

module.exports = { addVolume };
