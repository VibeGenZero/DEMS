const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir, loadFrontendApp } = require('./helpers');
process.env.SQLITE_PATH = path.join(createTempDir('site-live'), 'test.sqlite');
delete process.env.DATABASE_URL;
delete process.env.PGHOST;
const { db, doc, setDoc, deleteDoc } = require('../firebaseAdmin');
const { buildSiteUrl } = require('../utils/eventUrl');
const { storeMedia, deleteMedia, setMediaVisibility } = require('../utils/siteMedia');
const { resolveSiteBlocks, previewEvents, normalizeSitePreview } = require('../utils/siteLive');
const { observeSite, changedEvent, siteVersion } = require('../utils/siteSignals');

const now = new Date('2026-12-10T12:00:00.000Z');
const next = { id: 'a', title: 'Ausflug', startDate: '2026-12-10T13:00:00.000Z', status: 'active', description: 'privat',
    category: 'privat', accessMode: 'role-required', formFields: ['privat'], requiredRoles: ['privat'], checkinCode: 'privat',
    registrationDeadline: '2026-12-08T22:00:00.000Z', sitePreview: { enabled: true, text: 'Am Samstag' } };
const second = { ...next, seriesId: 'woche', id: 'b', startDate: '2026-12-17T13:00:00.000Z', title: 'Spieleabend' };
const banner = '/uploads/banners/00000000-0000-4000-8000-000000000001.png';
const content = (...types) => ({ mode: 'public', blocks: types.map(type => ({ type, settings: { limit: 3 } })) });

test('only changes affecting public cards signal a refresh and observers can leave', () => {
    let calls = 0;
    const stop = observeSite(() => { calls++; });
    const first = siteVersion();
    changedEvent(null, { ...next, status: 'draft' });
    changedEvent(next, { ...next, aiNotes: 'private' });
    assert.equal(first, siteVersion());
    changedEvent({ ...next, private: true }, { ...next, private: true, title: 'Vertraulich' });
    assert.equal(first, siteVersion());
    changedEvent(next, { ...next, visibility: 'private' });
    assert.notEqual(first, siteVersion());
    assert.equal(calls, 1);
    changedEvent(next, { ...next, status: 'cancelled' });
    assert.equal(calls, 2);
    stop();
    changedEvent(next, null);
    assert.equal(calls, 2);
});

test('public event cards are opt-in, ordered, safe and disappear at the end of each occurrence', () => {
    const live = { ...next, id: 'live', title: 'Heute', startDate: '2026-12-10T11:00:00.000Z' };
    const cards = previewEvents([
        second, { ...next, status: 'draft' }, { ...next, status: 'cancelled' },
        { ...next, private: true }, { ...next, isPrivate: true }, { ...next, hidden: true }, { ...next, visibility: 'private' },
        { ...next, sitePreview: undefined }, { ...next, sitePreview: { enabled: 'true' } },
        { ...next, id: 'archived', status: 'archived' }, { ...next, startDate: '' },
        { ...next, startDate: '2026-12-10T10:00:00.000Z' }, { ...next, bannerUrl: banner }, live
    ], now);
    assert.deepEqual(cards.map(row => row.title), ['Heute', 'Ausflug', 'Spieleabend']);
    assert.deepEqual(Object.keys(cards[1]).sort(), ['startDate','target','text','title']);
    assert.equal(cards[1].target, '#event/a');
    assert.doesNotMatch(JSON.stringify(cards), /privat|registrationDeadline|checkinCode/);
    const approved = { ...next, sitePreview: { ...next.sitePreview, includeBanner: true } };
    assert.equal(previewEvents([{ ...approved, bannerUrl: banner }], now)[0].bannerUrl, banner);
    assert.equal(previewEvents([{ ...approved, bannerUrl: 'https://example.org/banner' }], now)[0].bannerUrl, undefined);
    assert.equal(normalizeSitePreview({ enabled: 'yes' }).enabled, false);
});

test('withdrawing approval or cancelling changes countdown, stats and list on the next read', async () => {
    const save = event => setDoc(doc(db, 'events', event.id), event);
    await save(next);
    await save(second);
    const read = () => resolveSiteBlocks(content('countdown','events','stats'), null, { now });
    const first = await read();
    assert.equal(first.blocks[0].settings.items[0].title, 'Ausflug');
    assert.equal(first.blocks[2].settings.upcoming, 2);
    await save({ ...next, status: 'cancelled' });
    const switched = await read();
    assert.equal(switched.blocks[0].settings.items[0].title, 'Spieleabend');
    assert.equal(switched.blocks[2].settings.upcoming, 1);
    await save({ ...second, sitePreview: { enabled: false } });
    assert.deepEqual((await read()).blocks, []);
});

test('only members who can vote see polls and only enabled, available games get a projection', async () => {
    const poll = { title: 'Spieltag', status: 'open', accessMode: 'role-required', requiredRoles: ['team'] };
    await setDoc(doc(db, 'polls', 'a'), poll);
    await setDoc(doc(db, 'polls', 'b'), { ...poll, deadline: '2026-12-09T12:00:00Z' });
    const request = user => resolveSiteBlocks(content('games','polls'), user, { now, host: null });
    assert.deepEqual((await request()).blocks, []);
    assert.deepEqual((await request({ id:'1', roles:['team'], isMember:false })).blocks, []);
    assert.deepEqual((await request({ id:'1', roles:[], isMember:true })).blocks, []);
    const user = { id:'1', roles:['team'], isMember:true };
    const answer = await request(user);
    assert.deepEqual(answer.blocks[0].settings.items, [{ title: 'Spieltag', target: '#poll/a' }]);
    await setDoc(doc(db, 'plugin:spielesuche:games', 'game'), { game: 'Raids', host: 'hidden', size: 3, end: '2026-12-11T00:00:00Z' });
    await setDoc(doc(db, 'plugin:spielesuche:seats', 'seat'), { userId: 'hidden', gameId: 'game' });
    const host = { isEnabled: key => key === 'spielesuche' };
    const open = await resolveSiteBlocks(content('games'), user, { now, host });
    assert.equal(open.blocks[0].settings.items[0].title, 'Raids');
    assert.doesNotMatch(JSON.stringify(open), /hidden/);
});

test('a local event banner needs both library and card approval and keeps the image in use', async t => {
    const png = await require('sharp')({ create: { width: 20, height: 10, channels: 3, background: '#456' } }).png().toBuffer();
    const alt = 'Stern über dem See';
    const image = await storeMedia(png, { alt, kind: 'banner', visibility: 'private' }, 'private-owner');
    const path = '/api/site/media/' + image.id;
    const local = new URL(path.slice(1), buildSiteUrl('')).href;
    const event = doc(db, 'events', 'image-media');
    t.after(() => deleteDoc(event));
    const card = async (bannerUrl, includeBanner = true) => {
        await setDoc(event, { ...next, bannerUrl, sitePreview: { enabled: true, includeBanner } });
        const page = await resolveSiteBlocks(content('events'), null, { now });
        return page.blocks[0].settings.items.find(item => item.target === '#event/image-media');
    };
    assert.ok(!JSON.stringify(await card(local)).includes(image.id));
    await setMediaVisibility(image.id, 'public');
    assert.ok(!JSON.stringify(await card(local, false)).includes(image.id));
    assert.ok(!JSON.stringify(await card('https://outside.invalid' + path)).includes(image.id));
    const visible = await card(local);
    assert.deepEqual(visible.image, { id: image.id, alt });
    assert.doesNotMatch(JSON.stringify(visible), /private-owner|role|approval|description|https?:/);
    const { app } = await loadFrontendApp({});
    const html = app.renderSiteBlocks([{ type: 'events', settings: { items: [visible] } }], { guest: true });
    assert.ok(html.includes('src="' + path + '"') && html.includes('alt="' + alt + '"'));
    await assert.rejects(deleteMedia(image.id), { status: 409 });
    await assert.rejects(setMediaVisibility(image.id, 'private'), { status: 409 });
    await deleteDoc(event);
    await deleteMedia(image.id);
});

test('a clock and the following list show their shared date once in editor and visitor views', async () => {
    const { app } = await loadFrontendApp({});
    const [a, b] = previewEvents([next, second], now);
    const sources = { countdown: { items: [a] }, events: { items: [a, b] } };
    const types = ['countdown', 'games', 'events'];
    for (const guest of [true, false]) {
        for (const preview of [true, false]) {
            const blocks = types.map(type => ({ type, settings: preview ? {} : sources[type] || {} }));
            const html = app.renderSiteBlocks(blocks, { guest, sources: preview ? sources : undefined });
            assert.equal(html.split('Ausflug').length, 2);
            assert.ok(html.includes('Spieleabend'));
            assert.ok(html.includes('Weitere Termine'));
            assert.equal(app.renderSiteBlocks(blocks.slice(-1), { guest, sources }).split('Ausflug').length, 2);
        }
    }
});
