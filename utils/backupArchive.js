/** Bounded, private recovery files. No command, URL or path is accepted from a request. */
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { gzip, gunzip } = require('node:zlib');
const { promisify } = require('node:util');
const { Worker } = require('node:worker_threads');
const { BANNER_FILE, MAX_BANNER_BYTES, detectImageType, isBannerPath } = require('./bannerStore');
const compress = promisify(gzip);
const unpack = promisify(gunzip);
const MAX_BYTES = 192 * 1024 * 1024;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FORMAT = 'dems.recovery';
const VERSION = 1;
const preserveOnRestore = new Set(['backupPolicy', 'maintenanceSettings']);
const runtimeOnly = new Set(['sessions', 'pushDevices', 'pushQueue', ...preserveOnRestore]);
const digest = value => createHash('sha256').update(value).digest('hex');
const isId = id => typeof id === 'string' && ID.test(id);
const issue = (status, message) => Object.assign(new Error(message), { status });
const invalid = () => issue(422, 'Die Sicherung ist beschädigt oder nicht mit dieser Version kompatibel.');
const full = () => issue(507, 'Der Speicherplatz reicht für diese Sicherung nicht aus.');

function archiveFile(directory, id) {
    if (!isId(id)) throw issue(400, 'Ungültige Sicherungskennung.');
    return path.join(directory, id + '.gz');
}

async function ensurePrivate(directory) {
    const target = path.resolve(directory);
    const publicRoot = path.resolve(__dirname, '../public');
    const insidePublic = p => p === publicRoot || p.startsWith(publicRoot + path.sep);
    if (insidePublic(target)) throw invalid();
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || insidePublic(await fs.realpath(directory))) throw invalid();
    if (stat.mode & 0o077) await fs.chmod(directory, 0o700);
}

async function readFile(file, limit) {
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = await handle.stat();
        if (!stat.isFile() || !stat.size || stat.size > limit) throw invalid();
        return await handle.readFile();
    } finally { await handle.close(); }
}

function checkedImage(name, bytes) {
    if (!BANNER_FILE.test(name) || !bytes.length || bytes.length > MAX_BANNER_BYTES ||
        detectImageType(bytes) !== name.split('.').pop()) throw invalid();
}

function referencedImages(documents) {
    const refs = new Set();
    for (const { collection, data } of documents) {
        const value = collection === 'eventTemplates' ? data?.settings?.bannerUrl : data?.bannerUrl;
        if (isBannerPath(value)) refs.add(path.basename(value));
    }
    return refs;
}

async function validate(archive) {
    if (!archive || archive.format !== FORMAT || archive.version !== VERSION ||
        !['sqlite', 'postgres'].includes(archive.store) || !isId(archive.id) ||
        !Number.isFinite(Date.parse(archive.createdAt)) || !Array.isArray(archive.documents) ||
        !Array.isArray(archive.images)) throw invalid();
    const seen = new Set();
    const known = await fs.readdir(path.resolve(__dirname, '../db/migrations'));
    for (const row of archive.documents) {
        if (!row || typeof row.collection !== 'string' || typeof row.id !== 'string' || !row.collection || !row.id ||
            runtimeOnly.has(row.collection) || !row.data || typeof row.data !== 'object') throw invalid();
        if (row.collection === 'schemaMigrations' && !known.includes(row.id + '.js')) throw invalid();
        const key = JSON.stringify([row.collection, row.id]);
        if (seen.has(key)) throw invalid();
        seen.add(key);
    }
    const refs = referencedImages(archive.documents);
    for (const image of archive.images) {
        if (!refs.delete(image.name) || typeof image.bytes !== 'string') throw invalid();
        checkedImage(image.name, Buffer.from(image.bytes, 'base64'));
    }
    if (refs.size) throw invalid();
}

async function readArchive(options, meta) {
    const source = archiveFile(options.directory, meta.id);
    try {
        const bytes = await readFile(source, MAX_BYTES);
        if (digest(bytes) !== meta.digest) throw invalid();
        const archive = JSON.parse((await unpack(bytes, { maxOutputLength: MAX_BYTES })).toString('utf8'));
        await validate(archive);
        if (archive.id !== meta.id || archive.store !== meta.store ||
            archive.documents.length !== meta.documents || archive.images.length !== meta.images) throw invalid();
        return archive;
    } catch { throw invalid(); }
}

async function freeSpace(directory) {
    const stat = await fs.statfs(directory);
    return stat.bavail * stat.bsize;
}

async function saveArchive(options) {
    const { api, directory, media, availableBytes = freeSpace } = options;
    await ensurePrivate(directory);
    const documents = (await api.readSnapshot()).filter(row => !runtimeOnly.has(row.collection));
    const images = [];
    let size = Buffer.byteLength(JSON.stringify(documents));
    for (const name of referencedImages(documents)) {
        const bytes = await readFile(path.join(media, name), MAX_BANNER_BYTES);
        checkedImage(name, bytes);
        size += Math.ceil(bytes.length / 3) * 4;
        if (size > MAX_BYTES) throw full();
        images.push({ name, bytes: bytes.toString('base64') });
    }
    const archive = {
        format: FORMAT, version: VERSION, id: randomUUID(), createdAt: new Date().toISOString(),
        store: api.storeName, documents, images
    };
    await validate(archive);
    const json = JSON.stringify(archive);
    if (Buffer.byteLength(json) > MAX_BYTES) throw full();
    const bytes = await compress(json);
    if (bytes.length > MAX_BYTES || await availableBytes(directory) < bytes.length + 1048576) throw full();
    const meta = {
        id: archive.id, createdAt: archive.createdAt, store: archive.store, version: VERSION,
        bytes: bytes.length, documents: documents.length, images: images.length, digest: digest(bytes)
    };
    const file = archiveFile(directory, meta.id);
    const pending = file + '.part';
    const handle = await fs.open(pending, 'wx', 0o600);
    try {
        await handle.writeFile(bytes);
        await handle.sync();
        await handle.close();
        await fs.rename(pending, file);
        await readArchive(options, meta);
        return meta;
    } finally {
        await handle.close();
        await fs.unlink(pending).catch(() => {});
    }
}

/** Existing banner identifiers are immutable. Never overwrite another image. */
async function installImages(media, images, installed) {
    if (!images.length) return;
    await fs.mkdir(media, { recursive: true });
    if (!(await fs.lstat(media)).isDirectory()) throw invalid();
    for (const { name, bytes } of images) {
        const body = Buffer.from(bytes, 'base64');
        checkedImage(name, body);
        const file = path.join(media, name);
        const part = path.join(media, '.' + randomUUID() + '.tmp');
        try {
            await fs.writeFile(part, body, { flag: 'wx', mode: 0o600, flush: true });
            try {
                await fs.link(part, file);
                installed.push(file);
            } catch (error) {
                if (error.code !== 'EEXIST' || !body.equals(await readFile(file, MAX_BANNER_BYTES))) throw invalid();
            }
        } finally { await fs.unlink(part).catch(() => {}); }
    }
}

async function rehearse(archive) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(path.join(__dirname, 'backupRehearsal.js'), {
            workerData: archive, env: { SQLITE_PATH: ':memory:' }
        });
        const timeout = setTimeout(() => { worker.terminate(); reject(invalid()); }, 60000);
        let done = false;
        worker.once('message', ok => { done = ok === true; });
        worker.once('error', () => reject(invalid()));
        worker.once('exit', code => {
            clearTimeout(timeout);
            if (code === 0 && done) resolve();
            else reject(invalid());
        });
    });
}

module.exports = { archiveFile, issue, readArchive, saveArchive, installImages, rehearse, preserveOnRestore };
