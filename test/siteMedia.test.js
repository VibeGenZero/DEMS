const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const { createTempDir } = require('./helpers');

process.env.SQLITE_PATH = path.join(createTempDir('site-media'), 'test.sqlite');
for (const key of Object.keys(process.env)) {
    if (key === 'DATABASE_URL' || key.startsWith('PG')) delete process.env[key];
}

const { db, doc, getDoc, getDocs, collection } = require('../firebaseAdmin');
const { prepareImage, storeMedia, deleteMedia, listMedia, mediaFile } = require('../utils/siteMedia');
const { saveSiteDraft, publishSite, getSiteDraft, getPublishedSite, withdrawSite } = require('../utils/sitePages');

const png = () => sharp({ create: { width: 900, height: 300, channels: 4, background: '#471a98' } }).png().toBuffer();
const meta = { alt: 'Logo von DEMS', visibility: 'public', kind: 'logo' };
const image = item => ({ id: 'hero', type: 'image', visibility: 'public', settings: { mediaId: item.id, alt: 'ignored' } });

test('media refuses text, truncated images, oversized files and excessive dimensions', async () => {
    const real = await png();
    for (const input of [Buffer.from('not a PNG'), real.subarray(0, 40), Buffer.alloc(5242881),
        await sharp({ create: { width: 12000, height: 5, channels: 3, background: '#fff' } }).png().toBuffer()]) {
        await assert.rejects(prepareImage(input), err => [400, 413].includes(err.status));
    }
});

test('one image upload creates a compressed file and a proportional preview with safe metadata', async () => {
    const bytes = await png();
    for (const bad of [{ alt: '' }, { alt: 'x'.repeat(301) }, { visibility: 'everyone' }, { kind: 'script' }]) {
        await assert.rejects(storeMedia(bytes, { ...meta, ...bad }, 'a'), { status: 400 });
    }
    const item = await storeMedia(bytes, { ...meta, path: '../file' }, 'a');
    assert.equal(item.ownerId, 'a');
    assert.equal(item.alt, meta.alt);
    assert.deepEqual([item.width, item.height, item.format], [900, 300, 'webp']);
    assert.equal(item.path, undefined);
    const original = await mediaFile(item.id, false);
    const preview = await mediaFile(item.id, true);
    assert.equal(item.bytes, original.length);
    const thumb = await sharp(preview).metadata();
    assert.deepEqual([thumb.width, thumb.height], [360, 120]);
    assert.deepEqual((await listMedia()).find(row => row.id === item.id).usage, []);
    assert.deepEqual(await deleteMedia(item.id), { deleted: true });
    assert.equal((await getDoc(doc(db, 'siteMedia', item.id))).exists(), false);
    assert.equal((await getDocs(collection(db, 'siteMediaFiles'))).size, 0);
});

test('the draft and published logo are protected against deletion and its alt text comes from the library', async () => {
    const item = await storeMedia(await png(), meta, 'editor');
    const page = await saveSiteDraft({ revision: 0, mode: 'public', blocks: [image(item)] }, 'editor');
    assert.equal(page.blocks[0].settings.alt, meta.alt);
    await assert.rejects(deleteMedia(item.id), { status: 409 });
    const published = await publishSite(page.revision, 'editor');
    await saveSiteDraft({ ...published, blocks: [] }, 'editor');
    assert.equal((await getPublishedSite()).blocks[0].settings.mediaId, item.id);
    const info = (await listMedia()).find(row => row.id === item.id);
    assert.ok(info.usage.some(entry => entry.includes('Veröffentlichung')));
    await assert.rejects(deleteMedia(item.id), err => err.status === 409 && err.message.includes('Veröffentlichung'));
    await withdrawSite((await getSiteDraft()).revision, 'editor');
});

test('a private image can be previewed in a draft but never published, invalid ids cannot enter drafts', async () => {
    const item = await storeMedia(await png(), { ...meta, visibility: 'private' }, 'editor');
    const before = await getSiteDraft();
    for (const id of ['../test', '00000000-0000-4000-8000-000000000001']) {
        await assert.rejects(saveSiteDraft({ ...before, blocks: [image({ id })] }, 'editor'), { status: 400 });
    }
    const draft = await saveSiteDraft({ ...before, mode: 'public', blocks: [image(item)] }, 'editor');
    await assert.rejects(publishSite(draft.revision, 'editor'), { status: 400 });
    assert.equal((await getPublishedSite()).mode, 'classic');
    assert.equal((await getSiteDraft()).revision, draft.revision);
});
