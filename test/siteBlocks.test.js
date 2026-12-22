const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir, loadFrontendApp } = require('./helpers');
process.env.SQLITE_PATH = path.join(createTempDir('site-blocks'), 'test.sqlite');
delete process.env.DATABASE_URL;
delete process.env.PGHOST;
const { saveSiteDraft, getSiteDraft, getPublishedSite, publishSite, siteForViewer } = require('../utils/sitePages');
const { db, doc, setDoc } = require('../firebaseAdmin');
const { storeMedia, deleteMedia, setMediaVisibility, listMedia } = require('../utils/siteMedia');
const { randomUUID } = require('node:crypto');
const block = (type, settings = {}) => ({ type, id: randomUUID(), visibility: 'public', settings });
const page = blocks => ({ revision: 0, mode: 'public', blocks });
const link = { label: 'Kontakt', url: 'https://example.org/hallo' };

test('rich MiniPage blocks keep order, project public names only and protect nested assets', async () => {
    const png = await require('sharp')({ create: { width: 40, height: 40, channels: 3, background: '#456' } }).png().toBuffer();
    const images = await Promise.all(['Treffen', 'Gruppe', 'Finale'].map(alt =>
        storeMedia(png, { kind: 'gallery', visibility: 'public', alt }, 'admin')));
    const items = images.map(({ id }) => ({ mediaId: id }));
    const rows = [
        { ...block('hero', { title: 'Hallo', text: 'Einladung', buttons: [link], ...items[0] }), align: 'center', spacing: 'wide' },
        block('markdown', { text: '**Wichtig**' }),
        block('rules', { items: [{ text: 'Fair spielen' }] }),
        block('faq', { items: [{ question: 'Wann?', answer: 'Freitag' }] }),
        block('divider'), block('team', { items: [{ name: 'Max', role: 'Leitung', userId: 'private', ...items[1] }] }),
        block('gallery', { items }), ...['partners', 'social', 'header', 'footer', 'links'].map(type => block(type, { items: [link] }))
    ];
    const saved = await saveSiteDraft(page(rows), 'admin');
    const read = await getSiteDraft();
    assert.deepEqual(read.blocks.map(row => row.id), rows.map(row => row.id));
    await publishSite(saved.revision, 'admin');
    const live = siteForViewer(await getPublishedSite(), null);
    assert.deepEqual(live.blocks.map(row => row.type), rows.map(row => row.type));
    assert.deepEqual(live.blocks[6].settings.items.map(item => item.alt), ['Treffen', 'Gruppe', 'Finale']);
    assert.equal(live.blocks[0].align, 'center');
    assert.doesNotMatch(JSON.stringify(live), /private|userId|ownerId|updatedBy/);
    await assert.rejects(deleteMedia(images[2].id), { status: 409 });
    await assert.rejects(setMediaVisibility(images[2].id, 'private'), { status: 409 });
    const { app } = await loadFrontendApp({});
    const html = app.renderSiteBlocks(live.blocks);
    assert.match(html, /<summary>Wann\?<\/summary>/);
    assert.match(html, /Fair spielen/);
    assert.match(html, /alt="Finale"/);
    assert.match(html, /https:\/\/example.org\/hallo/);
    assert.match(html, /Leitung/);
    assert.match(html, /site-align-center/);
    assert.equal(app.renderSiteBlocks([block('unsupported', { text: 'private' })]), '');
});

test('MiniPage plugin blocks accept a reference and render only the resolved escaped content', async () => {
    const { siteBlock } = require('../utils/siteBlocks');
    const settings = { pluginId: 'demo', blockId: 'sample' };
    const row = { type: 'plugin', settings };
    assert.deepEqual(siteBlock(row), row);
    for (const extra of [{ html: '<img>' }, { blockId: 'bad/id' }, { pluginId: '/bad' }]) {
        assert.throws(() => siteBlock({ ...row, settings: { ...settings, ...extra } }));
    }
    const { app } = await loadFrontendApp({});
    const item = { ...settings, title: '<T>', text: '<img>', items: ['<x>'] };
    const rendered = app.renderSiteBlocks([row], { guest: true, sources: { plugin: { items: [item] } } });
    assert.match(rendered, /&lt;img&gt;/);
    assert.doesNotMatch(rendered, /<img>/);
    assert.equal(app.renderSiteBlocks([row], { guest: true }), '');
});

test('bad destinations, company-private fields and unsafe layouts cannot become public', async () => {
    const before = await getSiteDraft();
    const invalid = [
        ...['http://example.org', 'javascript:alert(1)', '//attack.com', 'https://admin:x@example.org', '#admin'].map(url =>
            block('links', { items: [{ label: 'Test', url }] })),
        block('team', { items: [{ userId: 'private' }] }), block('gallery', { items: [{ mediaId: 'missing' }] }),
        block('faq', { items: [{ question: 'Wann?' }] }), { ...block('divider'), align: 'center bad' }
    ];
    for (const row of invalid) {
        await assert.rejects(saveSiteDraft({ ...before, blocks: [row] }, 'a'), { status: 400 });
    }
    assert.deepEqual(await getSiteDraft(), before);
    const { app } = await loadFrontendApp({});
    const html = app.renderSiteBlocks([block('links', { items: [{ label: 'unsafe', url: 'javascript:alert(1)' }] }),
        block('team', { items: [{ name: '<img src=x>' }] })]);
    assert.doesNotMatch(html, /javascript:|<img src=x>/);
});

test('profile, news and group assets cannot be deleted or made private', async () => {
    const png = await require('sharp')({ create: { width: 8, height: 8, channels: 3, background: '#456' } }).png().toBuffer();
    const asset = await storeMedia(png, { kind: 'banner', visibility: 'public', alt: 'Starter' }, 'admin');
    for (const [collection, field] of [['memberProfiles','bannerId'],['communityPosts','imageId'],['communityGroups','bannerId']]) {
        await setDoc(doc(db, collection, 'test'), { [field]: asset.id });
        await assert.rejects(deleteMedia(asset.id), { status: 409 });
        await assert.rejects(setMediaVisibility(asset.id, 'private'), { status: 409 });
        assert.ok((await listMedia()).find(row => row.id === asset.id).usage.length);
        await setDoc(doc(db, collection, 'test'), {});
    }
    await deleteMedia(asset.id);
});
