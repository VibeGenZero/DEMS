/** Local recovery runs on the one DEMS process. Online operations never replace the active database. */
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { bannerDir } = require('./bannerStore');
const { archiveFile, issue, readArchive, saveArchive, installImages, rehearse, preserveOnRestore } = require('./backupArchive');

function errorFor(error) {
    if (error?.code === 'ENOSPC') return issue(507, 'Auf dem Datenträger ist nicht genügend Speicherplatz.');
    if (Number.isInteger(error?.status)) return error;
    return issue(500, 'Die Sicherung konnte nicht abgeschlossen werden. Prüfe Speicher, Medien und Zugriffsrechte.');
}

function validSchedule(value) {
    return value && typeof value.enabled === 'boolean' && typeof value.at === 'string' &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(value.at) && Number.isInteger(value.keep) &&
        value.keep >= 2 && value.keep <= 30 && Object.keys(value).every(key => ['enabled', 'at', 'keep'].includes(key));
}

function createBackupService(options) {
    const { api, directory, media } = options;
    const ref = (col, id = 'config') => api.doc(api.db, col, id);
    const policy = ref('backupPolicy');
    const read = async () => ({
        schedule: { enabled: false, at: '03:00', keep: 7 }, archives: [], pending: null,
        rollbackId: null, lastCheck: null, lastRun: null, lastRestore: null, scheduledDay: null,
        ...(await api.getDoc(policy)).data()
    });
    let busy = false;

    async function exclusive(run) {
        if (busy) throw issue(409, 'Es läuft bereits ein Sicherungsvorgang.');
        busy = true;
        try { return await run(await read()); }
        catch (error) { throw errorFor(error); }
        finally { busy = false; }
    }

    async function status() {
        const entry = await read();
        return {
            ...entry, busy, store: api.storeName, pending: entry.pending?.id || null,
            archives: entry.archives.map(({ digest, ...item }) => item)
        };
    }

    function findArchive(entry, id) {
        archiveFile(directory, id);
        const meta = entry.archives.find(row => row.id === id);
        if (!meta) throw issue(404, 'Die gewählte Sicherung ist nicht verfügbar.');
        return meta;
    }

    const record = (id, ok) => ({ id, ok, at: new Date().toISOString() });

    async function maintenance() {
        const flags = (await api.getDoc(ref('maintenanceSettings'))).data();
        if (!flags?.loginDisabled || !flags.registrationDisabled) {
            throw issue(409, 'Sperre zuerst im Wartungsmodus die Anmeldung und Registrierung.');
        }
    }

    // A write can fail after reaching the database. Keep every indexed copy and
    // leave the files alone if the outcome cannot be established.
    async function discardUnlisted(saved, installed = []) {
        if (!saved) return;
        const entry = await read().catch(() => null);
        if (!entry || entry.archives.some(row => row.id === saved.id)) return;
        const files = [archiveFile(directory, saved.id), ...installed];
        await Promise.all(files.map(file => fs.unlink(file).catch(() => {})));
    }

    async function storeArchive(entry) {
        let saved;
        try {
            saved = await saveArchive(options);
        } catch (error) {
            await api.setDoc(policy, { ...entry, lastRun: record(null, false) });
            throw error;
        }
        // Verify before rotation. Update the index before unlinking, keeping the
        // new copy and any pending recovery or operator rollback selection.
        const items = [saved, ...entry.archives];
        const keep = new Set([entry.rollbackId, entry.pending?.id]);
        const retain = items.filter((row, i) => i < entry.schedule.keep || keep.has(row.id));
        const expire = items.filter(row => !retain.includes(row));
        try {
            await api.setDoc(policy, { ...entry, archives: retain, lastRun: record(saved.id, true) });
        } catch (error) {
            await discardUnlisted(saved);
            throw error;
        }
        for (const item of expire) {
            await fs.unlink(archiveFile(directory, item.id)).catch(() => {});
        }
        return saved;
    }

    async function verify(id) {
        return exclusive(async entry => {
            const meta = findArchive(entry, id);
            try {
                await rehearse(await readArchive(options, meta));
            } catch (error) {
                await api.setDoc(policy, { ...entry, lastCheck: record(id, false) });
                throw error;
            }
            const lastCheck = record(id, true);
            await api.setDoc(policy, { ...entry, lastCheck });
            return lastCheck;
        });
    }

    async function prepare(id, by) {
        return exclusive(async entry => {
            const meta = findArchive(entry, id);
            if (entry.pending || !entry.lastCheck?.ok || entry.lastCheck.id !== id || !by) {
                throw issue(409, 'Prüfe zuerst genau diese Sicherung und hebe eine frühere Auswahl auf.');
            }
            await maintenance();
            await readArchive(options, meta);
            await api.setDoc(policy, { ...entry, pending: { id, by, digest: meta.digest } });
        });
    }

    async function restoreOnStartup() {
        return exclusive(async entry => {
            if (!entry.pending) return false;
            const { id, by, digest } = entry.pending;
            // Consume the request once. A crash before commit cannot create a restore loop.
            const safe = { ...entry, pending: null, lastRestore: record(id, false) };
            await api.setDoc(policy, safe);
            const installed = [];
            let rollback;
            try {
                await maintenance();
                const selected = findArchive(safe, id);
                if (selected.digest !== digest) return false;
                const archive = await readArchive(options, selected);
                await rehearse(archive);
                rollback = await saveArchive(options);
                await rehearse(await readArchive(options, rollback));
                const current = await api.readSnapshot();
                const batch = api.writeBatch(api.db);
                const keys = new Set(archive.documents.map(row => JSON.stringify([row.collection, row.id])));
                for (const row of current) {
                    if (preserveOnRestore.has(row.collection)) continue;
                    if (!keys.has(JSON.stringify([row.collection, row.id]))) batch.delete(ref(row.collection, row.id));
                }
                for (const row of archive.documents) batch.set(ref(row.collection, row.id), row.data);
                const lastRestore = record(id, true);
                batch.set(policy, {
                    ...safe, archives: [rollback, ...entry.archives], rollbackId: rollback.id, lastRestore
                });
                batch.set(ref('auditLogs', randomUUID()), {
                    action: 'RESTORE_BACKUP', adminId: by, timestamp: lastRestore.at, targetId: id,
                    details: { rollbackId: rollback.id }
                });
                await installImages(media, archive.images, installed);
                await batch.commit();
                return true;
            } catch {
                // A failed transaction leaves old documents and existing media intact.
                await discardUnlisted(rollback, installed);
                return false;
            }
        });
    }

    return {
        status, verify, prepare, restoreOnStartup,
        create: () => exclusive(storeArchive),
        configure: schedule => exclusive(async entry => {
            if (!validSchedule(schedule)) throw issue(400, 'Prüfe Uhrzeit und Aufbewahrung (2 bis 30 Sicherungen).');
            await api.setDoc(policy, { ...entry, schedule });
        }),
        cancel: () => exclusive(async entry => api.setDoc(policy, { ...entry, pending: null })),
        tick: (now = new Date()) => exclusive(async entry => {
            const day = now.toISOString().slice(0, 10);
            if (!entry.schedule.enabled || entry.scheduledDay === day || now.toISOString().slice(11, 16) < entry.schedule.at) return false;
            await storeArchive({ ...entry, scheduledDay: day });
            return true;
        })
    };
}

let shared;
function backups() {
    if (!shared) {
        const api = require('../firebaseAdmin');
        const directory = process.env.DEV_MOCK === 'true'
            ? path.resolve(process.env.SQLITE_PATH + '.backups') : path.resolve(process.cwd(), 'data/backups');
        shared = createBackupService({ api, directory, media: bannerDir() });
    }
    return shared;
}

function startBackups() {
    const tick = () => backups().tick().catch(error => {
        if (error.status !== 409) console.warn('Automatic backup failed:', errorFor(error).message);
    });
    tick();
    setInterval(tick, 60000).unref();
}

module.exports = { createBackupService, backups, startBackups };
