const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');

process.chdir(createTempDir('automation-runs'));
delete process.env.NODE_ENV;
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(process.cwd(), 'rules.sqlite');
const { ROLE_ID, CHANNEL_ID, PERSONAS } = require('../dev/mockGuild');
process.env.DISCORD_ADMIN_ROLE_ID = ROLE_ID.ADMIN;
const bot = require('../bot');
const { db, doc, setDoc, getDoc, getDocs, collection, deleteDoc, updateDoc } = require('../firebaseAdmin');
const { checkAutomations } = require('../utils/automationRuns');
const { sampleRule, ruleTemplates } = require('../utils/automationRules');
after(() => bot.client.destroy());

const now = new Date('2026-03-01T10:00:00Z');
const iso = hours => new Date(+now + hours * 3600000).toISOString();
const message = { kind: 'message', channelId: CHANNEL_ID.GENERAL, text: 'Noch Plätze frei.' };
const host = { actions: () => [], isEnabled: () => false, validateAction() { throw Error('private data'); } };
const deps = { now, bot, host };
const users = [...PERSONAS.map(person => person.userId), '200000000000000011'];
async function seed(id, count, spec = {}) {
    await setDoc(doc(db, 'events', id), { title: id, startDate: iso(24), status: 'active' });
    for (const userId of users.slice(0, count)) {
        await setDoc(doc(db, 'registrations', id + userId), { userId, eventId: id, status: 'accepted' });
    }
    const rule = { schemaVersion: 1, title: 'Erinnerung', eventId: id, trigger: { kind: 'remaining', hours: 24 },
        conditions: [{ field: 'accepted', op: 'lt', value: 5 }], actions: [message], ...spec };
    await setDoc(doc(db, 'automationRules', id), { rule, version: 1, active: true, updatedBy: users[0], activatedAt: iso(-48) });
}
async function runs(id) {
    return (await getDocs(collection(db, 'automationRuns'))).docs.map(row => row.data()).filter(run => run.ruleId === id);
}

test('one notice 24h before a short event, none for a full event, including restart and concurrent checks', async () => {
    await seed('short', 4);
    await seed('full', 5);
    const sent = [];
    const options = { ...deps, bot: { ...bot, sendPluginChannelMessage: async (id, payload) => {
        sent.push(payload.content);
        await checkAutomations(deps);
        return true;
    } } };
    await Promise.all([checkAutomations(options), checkAutomations(options)]);
    delete require.cache[require.resolve('../utils/automationRuns')];
    await require('../utils/automationRuns').checkAutomations({ ...options, now: new Date(iso(0.5)) });
    assert.equal(sent.length, 1);
    assert.match(sent[0], /short/);
    assert.equal((await runs('short'))[0].steps[0].state, 'done');
    assert.equal((await runs('full'))[0].steps[0].state, 'skipped');
});

test('sample rules simulate all three templates without a send, write, role change or external call', async () => {
    const templates = ruleTemplates({ roles: [{ id: ROLE_ID.VIP }], channels: [{ id: CHANNEL_ID.GENERAL }] });
    const before = (await getDocs(collection(db, 'automationRuns'))).size;
    assert.equal(templates.length, 3);
    for (const { rule, example } of templates) {
        const plan = sampleRule(rule, example, { channels: [{ id: CHANNEL_ID.GENERAL }], roles: [{ id: ROLE_ID.VIP }], feedback: true }, host);
        assert.ok(plan.steps.every(step => step.state === 'matched'));
    }
    assert.equal((await getDocs(collection(db, 'automationRuns'))).size, before);
});

test('disabled plugins, invalid conditions, offline or revoked permissions fail safely and independent steps continue', async () => {
    await seed('plugin', 3, { actions: [{ kind: 'plugin', key: 'plugin:test:off', parameters: { message: 'private data' } }, message] });
    await seed('invalid', 3, { conditions: [{ field: 'accepted', op: 'eval', value: 4 }] });
    await seed('denied', 3);
    await updateDoc(doc(db, 'automationRules', 'denied'), { updatedBy: users[2] });
    await seed('offline', 3);
    await updateDoc(doc(db, 'automationRules', 'offline'), { updatedBy: 'missing' });
    let sent = 0;
    const options = { ...deps, bot: { ...bot,
        sendPluginChannelMessage: async () => { sent++; return false; },
        fetchMemberRoleIds: id => id === 'missing' ? null : bot.fetchMemberRoleIds(id)
    } };
    for (let i = 0; i < 4; i++) await checkAutomations(options);
    assert.equal(sent, 1, 'no repeat of an uncertain delivery');
    for (const id of ['plugin', 'invalid', 'denied', 'offline']) {
        const [run] = await runs(id);
        assert.equal(run.state, 'failed', id);
        assert.doesNotMatch(JSON.stringify(run), /private data|Noch Plätze/);
    }
    assert.equal((await runs('offline'))[0].attempts, 3);
    assert.deepEqual((await runs('plugin'))[0].steps.map(step => step.state), ['failed', 'failed']);
});

test('end and participation triggers create a private report, grant an allowed role and ask for feedback once', async () => {
    const reports = { trigger: { kind: 'ended' }, actions: [{ kind: 'feedback' }, { kind: 'recap' }], conditions: [] };
    await seed('end', 1, reports);
    await updateDoc(doc(db, 'events', 'end'), { startDate: iso(-4), endDate: iso(-2) });
    await seed('role', 1, { trigger: { kind: 'completed', count: 2 }, conditions: [], actions: [{ kind: 'role', roleId: ROLE_ID.VIP }] });
    await updateDoc(doc(db, 'events', 'role'), { startDate: iso(-2), endDate: iso(-1) });
    let grants = 0;
    const options = { ...deps, host: { ...host, isEnabled: id => id === 'event-feedback' },
        bot: { ...bot, setPluginRole: async (id, role) => {
            assert.equal(id, users[0]);
            assert.equal(role, ROLE_ID.VIP);
            grants++;
            return { ok: true };
        } } };
    await checkAutomations(options);
    await checkAutomations(options);
    const report = (await getDoc(doc(db, 'eventReports', 'end'))).data();
    assert.ok(report.draft && !report.published);
    assert.equal(grants, 1);
    assert.equal((await runs('end'))[0].state, 'done');
    assert.equal((await getDocs(collection(db, 'notifications'))).size, 1);
});
