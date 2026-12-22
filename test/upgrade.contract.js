/** Representative 3.10 documents. Keep them independent of the current seed and its new fields. */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createTempDir } = require('./helpers');
const { runMigrations } = require('../db/migrate');
const { resolvePermissions } = require('../utils/permissions');

const STEP = '001-remove-orphan-comments';
const BANNER = '750d6971-fa29-4df1-8c39-66d268bbb164.png';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const now = '2026-12-01T10:00:00.000Z';
const member = '200000000000000003';
const raider = '200000000000000002';
const role = '110000000000000004';
const series = {
    title: 'Training', status: 'active', seriesId: 'old-series', maxParticipants: 1,
    bannerUrl: '/uploads/banners/' + BANNER, formFields: [{ label: 'Deine Rolle', type: 'text' }]
};
const first = '2098-02-01T17:00:00.000Z';
const second = '2098-02-08T17:00:00.000Z';

function legacy() {
    return {
        schemaMigrations: { [STEP]: { appliedAt: now, description: 'Kommentare gelöschter Events entfernen' } },
        events: {
            'old-a': { ...series, startDate: first },
            'old-b': { ...series, startDate: second },
            'old-private': { title: 'Privater Entwurf', status: 'draft', startDate: first, allowedRoles: [role] }
        },
        users: {
            [member]: { username: 'tom', roles: [], privacyAcceptedVersion: 3, notifications: { reminders: false } },
            [raider]: { username: 'lena', roles: [role], privacyAcceptedVersion: 3 }
        },
        registrations: {
            'old-1': { userId: raider, eventId: 'old-a', status: 'accepted', registeredAt: now, answers: { 'Deine Rolle': 'Tank' } },
            'old-2': { userId: member, eventId: 'old-a', status: 'waitlisted', registeredAt: now, waitlistPosition: 1 },
            'old-3': { userId: raider, eventId: 'old-b', status: 'pending', registeredAt: now }
        },
        comments: { 'old-note': { eventId: 'old-a', userId: raider, text: 'Nur für Mitglieder', createdAt: now } },
        pluginState: {
            spielesuche: { enabled: true, collections: ['templates'], confirmedVersion: '1.7.0' },
            badges: { enabled: false, collections: [] }
        },
        pluginSettings: { spielesuche: { values: { board: '120000000000000002' } } },
        'plugin:spielesuche:templates': {
            [member]: { userId: member, title: 'Koop', platform: 'PC', created: now, max: 4 }
        },
        eventTemplates: { 'old-tpl': { name: 'Training', settings: { ...series } } }
    };
}

async function writeLegacy(api) {
    const batch = api.writeBatch(api.db);
    for (const [collection, rows] of Object.entries(legacy())) {
        for (const [id, data] of Object.entries(rows)) batch.set(api.doc(api.db, collection, id), data);
    }
    await batch.commit();
}

async function restart(store) {
    await store.api.close();
    store.api = store.reopen();
    await store.api.ready();
    return runMigrations(store.api, { log() {} });
}

async function check(api) {
    const expected = legacy();
    const actual = {};
    for (const { collection, id, data } of await api.readSnapshot()) {
        if (['auditLogs', 'backupPolicy', 'maintenanceSettings'].includes(collection)) continue;
        (actual[collection] ||= {})[id] = data;
    }
    assert.deepEqual(actual, expected);
    assert.deepEqual(resolvePermissions({ id: raider, roles: actual.users[raider].roles }), []);
    assert.deepEqual(Object.keys(actual.registrations).sort(), ['old-1', 'old-2', 'old-3']);
    assert.equal(actual.sitePages, undefined);
    assert.equal(actual.memberProfiles, undefined);
}

async function fresh(store) {
    assert.deepEqual(await restart(store), [STEP]);
    assert.deepEqual(await restart(store), []);
    const rows = await store.api.readSnapshot();
    assert.deepEqual(rows.map(row => [row.collection, row.id]), [['schemaMigrations', STEP]]);
}

async function upgrade(store) {
    const { createBackupService } = require('../utils/backups');
    const root = createTempDir('upgrade');
    const media = path.join(root, 'banners');
    const file = path.join(media, BANNER);
    const service = () => createBackupService({ api: store.api, directory: path.join(root, 'archives'), media });
    await fs.mkdir(media);
    await fs.writeFile(file, PNG);
    await writeLegacy(store.api);
    const backup = await service().create();
    assert.equal(backup.images, 1);
    assert.equal(backup.documents, 15);
    for (let boot = 0; boot < 2; boot++) {
        assert.deepEqual(await restart(store), []);
        await check(store.api);
    }
    const api = store.api;
    const batch = api.writeBatch(api.db);
    batch.set(api.doc(api.db, 'maintenanceSettings', 'config'), { registrationDisabled: true, loginDisabled: true });
    batch.set(api.doc(api.db, 'sitePages', 'draft'), { revision: 1, mode: 'members', blocks: [] });
    batch.delete(api.doc(api.db, 'registrations', 'old-2'));
    batch.delete(api.doc(api.db, 'events', 'old-a'));
    batch.delete(api.doc(api.db, 'events', 'old-b'));
    batch.delete(api.doc(api.db, 'eventTemplates', 'old-tpl'));
    await batch.commit();
    await fs.unlink(file);
    await service().verify(backup.id);
    await service().prepare(backup.id, 'operator');
    assert.equal(await service().restoreOnStartup(), true);
    assert.deepEqual(await restart(store), []);
    assert.equal(await service().restoreOnStartup(), false);
    await check(store.api);
    assert.deepEqual(await fs.readFile(file), PNG);
    assert.equal((await service().status()).pending, null);
}

async function damaged(store) {
    const { createBackupService } = require('../utils/backups');
    await writeLegacy(store.api);
    const root = createTempDir('damaged-upgrade');
    const service = createBackupService({ api: store.api, directory: path.join(root, 'archives'), media: root });
    await fs.writeFile(path.join(root, BANNER), 'not an image');
    await assert.rejects(service.create(), error => error.status === 422 && /beschädigt/.test(error.message));
    assert.deepEqual((await service.status()).archives, []);
    assert.deepEqual(await restart(store), []);
    await check(store.api);
}

module.exports = { upgrade, fresh, damaged };
