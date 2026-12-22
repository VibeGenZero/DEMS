/** Size probes run outside HTTP requests. A failed component does not mask the other one. */
const path = require('node:path');
const fs = require('node:fs/promises');

async function directoryBytes(dir) {
    let count = 0;
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const name = path.join(dir, entry.name);
        if (entry.isDirectory()) count += await directoryBytes(name);
        if (entry.isFile()) count += (await fs.stat(name)).size;
    }
    return count;
}

async function uploadsSize() {
    try {
        return await directoryBytes(process.env.UPLOAD_DIR || path.join(process.cwd(), 'data', 'uploads'));
    } catch (error) {
        if (error.code === 'ENOENT') return 0;
        throw error;
    }
}

function createStorageMonitor({ uploads = uploadsSize, database = () => require('../firebaseAdmin').measureBytes() } = {}) {
    let current = { dataBytes: null, uploadsBytes: null, updatedAt: null };
    let timer;
    let running;
    async function probe(read) {
        try {
            const bytes = await read();
            return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
        } catch { return null; }
    }
    function measure() {
        if (!running) running = Promise.all([probe(database), probe(uploads)])
            .then(([dataBytes, uploadsBytes]) => { current = { dataBytes, uploadsBytes, updatedAt: new Date().toISOString() }; })
            .finally(() => { running = null; });
        return running;
    }
    function start() {
        if (timer) return;
        measure();
        timer = setInterval(measure, 10 * 60000);
        timer.unref();
    }
    return { start, measure, stop() { clearInterval(timer); timer = null; }, snapshot: () => ({ ...current }) };
}

module.exports = { createStorageMonitor, storageMonitor: createStorageMonitor() };
