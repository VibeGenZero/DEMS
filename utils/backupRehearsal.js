/** Runs in a worker with only an in-memory SQLite store, never the active connection. */
const { workerData, parentPort } = require('node:worker_threads');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { installImages } = require('./backupArchive');
const { runMigrations } = require('../db/migrate');

async function restoreCopy() {
    if (!parentPort || process.env.SQLITE_PATH !== ':memory:' || process.env.DATABASE_URL || process.env.PGHOST) {
        throw new Error('Verification needs an isolated store.');
    }
    const api = require('../firebaseAdmin');
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dems-check-'));
    try {
        const batch = api.writeBatch(api.db);
        for (const row of workerData.documents) batch.set(api.doc(api.db, row.collection, row.id), row.data);
        await batch.commit();
        assert.deepEqual(await api.readSnapshot(), workerData.documents);
        await installImages(folder, workerData.images, []);
        for (const image of workerData.images) {
            assert.equal((await fs.readFile(path.join(folder, image.name))).toString('base64'), image.bytes);
        }
        await runMigrations(api, { log: () => {} });
    } finally {
        await api.close();
        await fs.rm(folder, { recursive: true, force: true });
    }
}
if (parentPort) restoreCopy().then(() => parentPort.postMessage(true), () => parentPort.postMessage(false));
