/** Registered by the existing isolated SQLite and PostgreSQL contract runners. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { createTempDir } = require('./helpers');

const filename = 'dc5f0562-4309-451b-a5c9-03af7dde9b03.png';
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const userId = 'admin';
const mail = 'notifications';
const settings = { enabled: true, at: '03:30', keep: 3 };

async function fixture(api) {
    const { createBackupService } = require('../utils/backups');
    const root = createTempDir('recovery');
    const directory = path.join(root, 'archives');
    const media = path.join(root, 'banners');
    const file = path.join(media, filename);
    await fs.mkdir(media);
    await fs.writeFile(file, image);
    const ref = (col, id) => api.doc(api.db, col, id);
    const event = ref('events', 'eve');
    const reg = ref('registrations', 'reg');
    const session = ref('sessions', 'sid');
    const policy = ref('maintenanceSettings', 'config');
    const get = async doc => (await api.getDoc(doc)).data();
    const maintenance = () => api.setDoc(policy, { registrationDisabled: true, loginDisabled: true });
    const data = { title: 'Abend', bannerUrl: '/uploads/banners/' + filename };
    await api.setDoc(event, data);
    await api.setDoc(reg, { eventId: event.id, userId: 'm', status: 'pending' });
    await api.setDoc(ref(mail, 'message'), { userId: 'm' });
    await api.setDoc(session, { userId: 'm' });
    await api.setDoc(ref('pushDevices', 'grant'), { userId: 'm', endpoint: 'never-export-this-device' });
    await api.setDoc(ref('pushQueue', 'queued'), { userId: 'm', deliverAt: new Date().toISOString() });
    const options = { api, directory, media };
    return { ...options, ref, file, event, reg, data, session, policy, get, maintenance, service: createBackupService(options) };
}

async function roundTrip({ api }) {
    const { service, file, directory, media, event, reg, session, data, policy, ref, get, maintenance } = await fixture(api);
    const { createBackupService } = require('../utils/backups');
    await service.configure(settings);
    assert.deepEqual((await service.status()).schedule, settings);
    const archive = await service.create();
    assert.equal(archive.store, api.storeName);
    assert.equal(archive.images, 1);
    assert.equal((await fs.stat(path.join(directory, archive.id + '.gz'))).mode & 0o077, 0);
    await api.setDoc(event, { title: 'Neuer Stand' });
    await api.deleteDoc(reg);
    await fs.unlink(file);
    await service.verify(archive.id);
    assert.equal((await get(event)).title, 'Neuer Stand');
    assert.equal(await get(reg), undefined);
    await maintenance();
    await service.prepare(archive.id, userId);
    assert.equal((await get(event)).title, 'Neuer Stand');
    const next = createBackupService({ api, directory, media });
    assert.equal(await next.restoreOnStartup(), true);
    assert.equal(await next.restoreOnStartup(), false);
    assert.deepEqual(await get(event), data);
    assert.equal((await get(reg)).status, 'pending');
    assert.deepEqual(await fs.readFile(file), image);
    assert.equal((await get(ref(mail, 'message'))).userId, 'm');
    assert.equal(await get(session), undefined);
    assert.equal(await get(ref('pushDevices', 'grant')), undefined);
    assert.equal(await get(ref('pushQueue', 'queued')), undefined);
    assert.ok((await get(policy)).loginDisabled);
    const { rollbackId, pending } = await next.status();
    assert.notEqual(rollbackId, archive.id);
    assert.equal(pending, null);
    await next.verify(rollbackId);
    await next.prepare(rollbackId, userId);
    assert.equal(await next.restoreOnStartup(), true);
    assert.equal((await get(event)).title, 'Neuer Stand');
    assert.equal(await get(reg), undefined);
}

async function failureCases({ api, storage }) {
    const { service, file, directory, media, event, data, get, maintenance } = await fixture(api);
    const { createBackupService } = require('../utils/backups');
    const archive = await service.create();
    const target = path.join(directory, archive.id + '.gz');
    await assert.rejects(service.verify('../config'), { status: 400 });
    await assert.rejects(service.prepare(archive.id, userId), { status: 409 });
    await service.verify(archive.id);
    await assert.rejects(service.prepare(archive.id, userId), { status: 409 });
    await maintenance();
    await service.prepare(archive.id, userId);
    const bytes = await fs.readFile(target);
    const wrong = JSON.parse(zlib.gunzipSync(bytes));
    wrong.version++;
    await fs.writeFile(target, zlib.gzipSync(JSON.stringify(wrong)));
    await assert.rejects(service.verify(archive.id));
    await fs.writeFile(target, 'defekt');
    assert.equal(await service.restoreOnStartup(), false);
    assert.deepEqual(await get(event), data);
    assert.deepEqual(await fs.readFile(file), image);
    assert.equal((await service.status()).pending, null);
    await fs.writeFile(target, bytes);
    const full = createBackupService({ api, directory, media, availableBytes: async () => 0 });
    await assert.rejects(full.create(), { status: 507 });
    assert.deepEqual(await fs.readFile(target), bytes);
    const runs = await Promise.allSettled([service.create(), service.create()]);
    assert.equal(runs.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(runs.find(result => result.status === 'rejected').reason.status, 409);
    await service.verify(archive.id);
    await service.prepare(archive.id, userId);
    await api.setDoc(event, { title: 'Intakt' });
    const apply = storage.applyBatch;
    storage.applyBatch = async ops => {
        if (ops.some(op => op.collection === 'events')) throw new Error('transaction failed');
        return apply(ops);
    };
    try {
        assert.equal(await service.restoreOnStartup(), false);
        assert.equal((await get(event)).title, 'Intakt');
    } finally { storage.applyBatch = apply; }
    const failing = createBackupService({
        api: { ...api, setDoc: async () => { throw new Error('index unavailable'); } }, directory, media
    });
    await assert.rejects(failing.create(), { status: 500 });
    await service.configure({ ...settings, keep: 2 });
    assert.equal(await service.tick(new Date('2026-01-03T02:25:00Z')), false);
    assert.equal(await service.tick(new Date('2026-01-03T03:30:00Z')), true);
    assert.equal(await service.tick(new Date('2026-01-03T03:31:00Z')), false);
    const archives = (await service.status()).archives;
    assert.equal(archives.length, 2);
    for (const meta of archives) await service.verify(meta.id);
    // Failed transactions must not leave private rollback files outside retention.
    assert.deepEqual((await fs.readdir(directory)).sort(), archives.map(row => row.id + '.gz').sort());
}

module.exports = { roundTrip, failureCases };
