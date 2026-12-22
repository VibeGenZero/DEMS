const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { MessageFlags } = require('discord.js');
const { createTempDir, createFakeInteraction, dispatchInteraction } = require('./helpers');
const root = createTempDir('discord-digests');
process.chdir(root);
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(root, 'test.sqlite');
process.env.TIMEZONE = 'Europe/Berlin';
const bot = require('../bot');
const { db, doc, setDoc, getDoc } = require('../firebaseAdmin');
const channelId = '120000000000000002';
const otherChannel = '120000000000000003';
const now = new Date('2027-03-28T22:15:00Z');
const open = { id: 'public', title: 'Freitag', startDate: '2027-04-02T18:00:00Z', status: 'active',
    sitePreview: { enabled: true }, description: 'Secret text', userName: 'Secret name', offer: 'Secret offer' };

test('my-events excludes drafts, shows the next date and keeps time-limited offers private and actionable', async () => {
    const startDate = new Date(Date.now() + 86400000).toISOString();
    await setDoc(doc(db, 'events', 'draft'), { title: 'Secret draft', status: 'draft', startDate });
    await setDoc(doc(db, 'events', 'active'), { title: 'Angebot A', status: 'active', startDate });
    await setDoc(doc(db, 'events', 'other'), { title: 'Termin B', status: 'active', startDate });
    const expiresAt = new Date(Date.now() + 3600000).toISOString();
    await setDoc(doc(db, 'registrations', 'offer-a'), { userId: 'a', eventId: 'active', status: 'offered', offer: { expiresAt } });
    await setDoc(doc(db, 'registrations', 'hidden'), { userId: 'a', eventId: 'draft', status: 'accepted' });
    await setDoc(doc(db, 'registrations', 'reg-b'), { userId: 'b', eventId: 'other', status: 'accepted' });
    const command = async userId => {
        const interaction = createFakeInteraction({ kind: 'command', commandName: 'my-events', userId });
        await dispatchInteraction(bot.client, interaction);
        const payload = interaction.calls[0][1];
        assert.ok(payload.flags & MessageFlags.Ephemeral);
        return JSON.stringify(payload);
    };
    const first = await command('a');
    assert.doesNotMatch(first, /Secret|Termin B/);
    assert.match(first, /my_offer_accept:offer-a/);
    assert.match(first, /my_offer_decline:offer-a/);
    const second = await command('b');
    assert.match(second, /Nächster Termin/);
    assert.doesNotMatch(second, /Angebot A|my_offer/);
    const forged = createFakeInteraction({ kind: 'button', customId: 'my_offer_accept:offer-a', userId: 'b' });
    await dispatchInteraction(bot.client, forged);
    assert.ok(forged.calls[0][1].flags & MessageFlags.Ephemeral);
    assert.equal((await getDoc(doc(db, 'registrations', 'offer-a'))).data().status, 'offered');
});

function sink() {
    const calls = [];
    const publish = async data => {
        calls.push(data);
        return { ok: true, messageId: data.messageId || String(calls.length) };
    };
    return { calls, publish };
}

test('the local Monday starts at midnight after the DST change, only approved public dates appear and moves edit in place', async () => {
    const { runDigests } = require('../utils/discordDigests');
    const { calls, publish } = sink();
    const settings = { weekly: channelId, overview: otherChannel };
    const events = [open,
        { ...open, id: 'next', title: 'Folgewoche', startDate: '2027-04-04T22:00:00Z' },
        { ...open, id: 'draft', title: 'Hidden', status: 'draft' },
        { ...open, id: 'role', title: 'Hidden', accessMode: 'role-required', requiredRoles: ['r'] },
        { ...open, id: 'private', title: 'Hidden', sitePreview: null }];
    const run = () => runDigests({ settings, now, events, publish });
    await Promise.all([run(), run()]);
    assert.equal(calls.length, 2);
    const weekly = calls.find(item => item.channelId === channelId);
    assert.match(weekly.content, /29\.03\.2027/);
    assert.match(weekly.content, /Freitag/);
    assert.doesNotMatch(weekly.content, /Folgewoche|Secret|Hidden/);
    assert.match(calls.find(item => item.channelId === otherChannel).content, /Folgewoche/);
    assert.doesNotMatch(JSON.stringify(calls), /Secret|Hidden/);
    events[0] = { ...open, startDate: '2027-04-03T17:00:00Z' };
    await run();
    assert.equal(calls.length, 4);
    assert.ok(calls.slice(2).every(row => row.messageId));
    await runDigests({ settings, now, events: [], publish });
    await runDigests({ settings, now: new Date('2027-03-31T12:00:00Z'), events: [], publish });
    assert.equal(calls.length, 6);
    assert.match(calls[4].content, /Keine/);
});

test('long overview pages shrink without stale dates or duplicate sends and offline attempts report failure', async () => {
    const { runDigests } = require('../utils/discordDigests');
    const settings = { overview: 'special' };
    const events = Array.from({ length: 48 }, (_, index) => ({ ...open, title: 'Test ' + 'x'.repeat(100), id: 'event-' + index }));
    const { calls, publish } = sink();
    await runDigests({ now, settings, events, publish });
    assert.ok(calls.length > 2);
    assert.ok(calls.every(row => row.content.length <= 2000));
    const count = calls.length;
    await runDigests({ now, settings, events: [open], publish });
    assert.equal(calls.length, count * 2);
    assert.ok(calls.slice(count).every(row => row.messageId && !row.content.includes('xxxx')));
    const error = await runDigests({ now, settings, events: [], publish: async () => ({ ok: false }) });
    assert.equal(error.overview, 'failed');
});

test('only an explicitly approved published report can send its summary and withdrawal replaces its original message', async () => {
    const { publishReport, withdrawReport } = require('../utils/discordDigests');
    const { calls, publish } = sink();
    const event = { ...open, status: 'archived', endDate: '2027-04-02T20:00:00Z' };
    const id = 'ended';
    await setDoc(doc(db, 'events', id), event);
    const request = { id, channelId, now: new Date('2027-04-03T10:00:00Z'), publish };
    await assert.rejects(publishReport(request));
    await setDoc(doc(db, 'eventReports', id), { draft: { summary: 'Secret' }, published: { summary: 'Alles gut', rows: [{ name: 'Secret' }] } });
    await assert.rejects(publishReport(request));
    await publishReport({ ...request, approved: true });
    await publishReport({ ...request, approved: true });
    assert.equal(calls.length, 1);
    assert.match(calls[0].content, /Alles gut/);
    assert.doesNotMatch(calls[0].content, /Secret/);
    await withdrawReport(id, publish);
    assert.equal(calls[1].messageId, '1');
    assert.doesNotMatch(calls[1].content, /Alles gut/);
});
