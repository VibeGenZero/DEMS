const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');

process.chdir(createTempDir('editorial-ai'));
delete process.env.NODE_ENV;
Object.assign(process.env, { DEV_MOCK: 'true', DEV_SQLITE_PATH: path.join(process.cwd(), 'dev.sqlite'), SQLITE_PATH: path.join(process.cwd(), 'dev.sqlite'),
    AI_PROVIDER: 'mock', AI_MODEL: 'mock-1' });
const { db, doc, setDoc, getDoc } = require('../firebaseAdmin');
const { saveAiSettings } = require('../ai/settings');
const { editorialDraft } = require('../ai/editorial');
const { AiError } = require('../ai/errors');
const bot = require('../bot');
after(() => bot.client.destroy());

const now = new Date('2026-03-10T12:00:00Z');
const user = { id: 'secret-admin', isAdmin: true };
const ask = (input, options = {}) => editorialDraft({ input, user, now, ...options });
const eventRef = doc(db, 'events', 'party');
const siteRef = doc(db, 'sitePages', 'published');
const reportRef = doc(db, 'eventReports', 'party');
const source = { title: 'Abend', aiNotes: 'private notes', checkinCode: 'secret-code', status: 'active', startDate: '2026-03-09T12:00:00Z' };
const text = 'Komm vorbei!';
const respond = reply => ({ chat: async () => ({ text: reply }) });

before(async () => {
    await saveAiSettings({ adminAssistant: true });
    await setDoc(siteRef, { mode: 'classic', blocks: [] });
    await setDoc(eventRef, source);
    await setDoc(doc(db, 'registrations', 'private-id'), { eventId: 'party', status: 'accepted', userId: 'hidden-user', answers: ['private'] });
});

test('website, news and Discord drafts use distinct tasks and typed fields, leave the live page and event untouched', async () => {
    const prompts = [];
    const client = { chat: async request => { prompts.push(request); return { text }; } };
    for (const input of [
        { kind: 'website', blockType: 'text', text: 'Willkommen!', request: 'Kürzer' },
        { kind: 'news', text: 'Neues vom Wochenende' },
        { kind: 'announcement', eventId: 'party', text: 'Mach mit!' }
    ]) assert.deepEqual(await ask(input, { client }), { text });
    assert.equal(new Set(prompts.map(p => p.system)).size, 3);
    assert.doesNotMatch(JSON.stringify(prompts), /private|secret-|hidden-user/);
    assert.doesNotMatch(prompts[0].system, /Willkommen|Kürzer/);
    assert.match(JSON.stringify(prompts[0].messages), /Willkommen/);
    assert.match(JSON.stringify(prompts[2].messages), /Abend/);
    assert.deepEqual((await getDoc(siteRef)).data(), { mode: 'classic', blocks: [] });
    assert.deepEqual((await getDoc(eventRef)).data(), source);
});

test('statistics and released feedback send only bounded aggregates, never raw comments, names, drafts or browser metrics', async () => {
    const prompts = [];
    const client = { chat: async request => { prompts.push(request); return { text }; } };
    const feedback = async () => ({ count: 3, average: 4, comments: ['private'] });
    const input = { kind: 'feedback', eventId: 'party' };
    await assert.rejects(ask(input, { client, feedback }), { status: 409 });
    await setDoc(reportRef, { draft: { feedback: true, summary: 'private draft' } });
    await assert.rejects(ask(input, { client, feedback: async () => ({ count: 2, average: 5 }) }), { status: 409 });
    await assert.rejects(ask({ kind: 'insights', range: '90', members: ['hidden-user'] }, { client }), { status: 400 });
    await assert.rejects(ask({ kind: 'insights', range: 'forever' }, { client }), { status: 400 });
    assert.equal(prompts.length, 0);
    await ask(input, { client, feedback });
    await ask({ kind: 'insights', range: '90' }, { client });
    assert.doesNotMatch(JSON.stringify(prompts), /hidden-user|private|secret-|Abend/);
    assert.deepEqual(JSON.parse(prompts[0].messages[0].text), { count: 3, average: 4 });
    const metrics = JSON.parse(prompts[1].messages[0].text);
    assert.equal(metrics.range, '90');
    assert.equal(metrics.totals.events, 1);
    assert.equal(metrics.totals.accepted, 1);
    assert.deepEqual(Object.keys(metrics).sort(), ['range', 'totals']);
});

test('invalid input, insufficient privileges or disabled AI never call a provider. Invalid output cannot become a draft', async () => {
    let calls = 0;
    const client = { chat: async () => { calls++; return { text }; } };
    const input = { kind: 'news', text: 'Hallo' };
    await assert.rejects(ask(input, { client, user: { id: 'visitor' } }), { status: 403 });
    await setDoc(doc(db, 'events', 'private-party'), { ...source, visibility: 'private' });
    for (const viewer of [null, { id: 'member', isAdmin: false, permissions: ['events.manage', 'insights.read'] }]) {
        for (const draft of [{ kind: 'announcement', eventId: 'private-party' },
            { kind: 'feedback', eventId: 'private-party' }, { kind: 'insights', range: '90' }]) {
            await assert.rejects(ask(draft, { client, user: viewer }), { status: 403 });
        }
    }
    await saveAiSettings({ adminAssistant: false });
    await assert.rejects(ask(input, { client }), { status: 404 });
    await saveAiSettings({ adminAssistant: true });
    for (const bad of [{ ...input, token: 'secret' }, { kind: 'publish' }, { kind: 'website', blockType: 'team', text },
        { kind: 'website', blockType: 'title', text: 'x'.repeat(201) }, { kind: 'news', request: 'x'.repeat(501) }]) {
        await assert.rejects(ask(bad, { client }), { status: 400 });
    }
    await assert.rejects(ask({ kind: 'announcement', eventId: 'missing' }, { client }), { status: 404 });
    assert.equal(calls, 0);
    await assert.rejects(ask({ kind: 'website', blockType: 'title', text }, { client: respond('x'.repeat(201)) }), { status: 502 });
    await assert.rejects(ask({ kind: 'announcement', eventId: 'party' }, { client: respond('@everyone Spam') }), { status: 502 });
    await assert.rejects(ask(input, { client: { chat: async () => { throw new AiError('timeout'); } } }), { status: 503 });
});
