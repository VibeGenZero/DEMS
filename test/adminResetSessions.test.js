const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createTempDir, startServer, createClient } = require('./helpers');

// Own server: the reset wipes every user, which would break the shared devServer tests
let server;

before(async () => {
    const tmpDir = createTempDir('admin-reset');
    process.env.SQLITE_PATH = path.join(tmpDir, 'dev.sqlite');
    for (const key of Object.keys(process.env)) {
        if (key === 'DATABASE_URL' || key.startsWith('PG')) delete process.env[key];
    }
    server = await startServer('dev/start.js', {
        DEV_SQLITE_PATH: process.env.SQLITE_PATH,
        DEV_UPLOAD_DIR: path.join(tmpDir, 'uploads')
    });
});

after(() => server.stop());

async function loginAs(personaId) {
    const client = createClient(server.baseUrl);
    const res = await client.request(`/auth/dev-login/${personaId}`);
    assert.equal(res.status, 302);
    return client;
}

const currentUser = async (client) => (await client.request('/auth/me')).json();

test('wiping the users ends their sessions, admins stay logged in', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    assert.ok((await currentUser(member))?.id, 'member is logged in before the reset');
    const { db, doc, setDoc, getDoc } = require('../firebaseAdmin');
    const notice = doc(db, 'notifications', 'reset-test');
    const profile = doc(db, 'memberProfiles', (await currentUser(member)).id);
    const related = ['eventLibraries', 'pushDevices', 'pushQueue', 'discordDeliveries', 'discordDigestSettings',
        'notificationOutbox', 'communityContacts', 'communityGroups', 'communityGroupEvents', 'automationRules', 'automationRuns']
        .map(name => doc(db, name, 'reset-test'));
    for (const ref of related) await setDoc(ref, { userId: (await currentUser(member)).id });
    await setDoc(profile, { interests: ['Tischtennis'] });
    await setDoc(notice, { userId: (await currentUser(member)).id, deletedAt: new Date().toISOString() });

    const res = await admin.send('DELETE', '/api/admin/reset', { password: 'dev', targets: ['users'] });
    assert.equal(res.status, 200);

    assert.equal(await currentUser(member), null);
    assert.equal((await getDoc(notice)).exists(), false);
    assert.equal((await getDoc(profile)).exists(), false);
    for (const ref of related) assert.equal((await getDoc(ref)).exists(), false);
    const settings = await member.send('PUT', '/api/user/settings', { acceptInvitations: false });
    assert.equal(settings.status, 401);
    assert.ok((await currentUser(admin))?.isAdmin, 'the admin who ran the reset keeps the session');
});

test('wiping events also removes their team sheets and reports, while preserving member preferences', async () => {
    const admin = await loginAs('admin');
    const { db, doc, setDoc, getDoc } = require('../firebaseAdmin');
    const teams = doc(db, 'eventTeams', 'dev-event-open');
    const report = doc(db, 'eventReports', 'dev-event-open');
    const prefs = doc(db, 'discordDigestSettings', 'member');
    for (const ref of [teams, report, prefs]) await setDoc(ref, { title: 'Probe' });
    const answer = await admin.send('DELETE', '/api/admin/reset', { password: 'dev', targets: ['events'] });
    assert.equal(answer.status, 200);
    for (const ref of [teams, report]) assert.equal((await getDoc(ref)).exists(), false);
    assert.equal((await getDoc(prefs)).exists(), true);
});
