const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createTempDir } = require('./helpers');

// Text the dots of the boot screen form (2026-12-01 boot screen design)
const tmpDir = createTempDir('boot-text');
process.chdir(tmpDir);
delete process.env.NODE_ENV;
process.env.SQLITE_PATH = path.join(tmpDir, 'boot.sqlite');

const { db, doc, getDoc, deleteDoc } = require('../firebaseAdmin');
const bootText = require('../utils/bootText');

beforeEach(async () => {
    await deleteDoc(doc(db, 'appearance', 'config'));
    bootText.forgetBootSettings();
});

test('without a stored setting the dots form DEM_SYSTEM', async () => {
    const settings = await bootText.getBootSettings();
    assert.deepEqual(settings, { mode: 'dems', customText: '' });
    assert.equal(bootText.resolveBootText(settings, 'Gilde'), 'DEM_SYSTEM');
    assert.equal(bootText.BOOT_TEXT_DEFAULT, 'DEM_SYSTEM');
    assert.equal(bootText.BOOT_TEXT_MAX_LENGTH, 24);
});

test('the server mode uses the Discord name, an empty one falls back', () => {
    assert.equal(bootText.resolveBootText({ mode: 'server' }, 'Nachtwache Gaming'), 'Nachtwache Gaming');
    assert.equal(bootText.resolveBootText({ mode: 'server' }, '  '), 'DEM_SYSTEM');
    assert.equal(bootText.resolveBootText({ mode: 'custom', customText: '' }, 'Gilde'), 'DEM_SYSTEM');
});

test('an own text is trimmed and stored with who saved it', async () => {
    const saved = await bootText.saveBootSettings({ mode: 'custom', customText: '  Raid Night HQ ' }, 'a1');
    assert.deepEqual(saved, { mode: 'custom', customText: 'Raid Night HQ' });
    const stored = (await getDoc(doc(db, 'appearance', 'config'))).data();
    assert.equal(stored.updatedBy, 'a1');
    assert.ok(Date.parse(stored.updatedAt));
    bootText.forgetBootSettings();
    assert.equal(bootText.resolveBootText(await bootText.getBootSettings(), 'Gilde'), 'Raid Night HQ');
});

test('invalid input is refused with a code', async () => {
    await assert.rejects(bootText.saveBootSettings({ mode: 'x' }, 'a'), (err) => err.code === 'invalid_mode');
    await assert.rejects(bootText.saveBootSettings({ mode: 'custom', customText: '   ' }, 'a'), (err) => err.code === 'empty_text');
    await assert.rejects(bootText.saveBootSettings({ mode: 'custom', customText: 'x'.repeat(25) }, 'a'), (err) => err.code === 'too_long');
    await assert.rejects(bootText.saveBootSettings({ mode: 'custom', customText: 42 }, 'a'), (err) => err.code === 'empty_text');
    assert.equal((await bootText.saveBootSettings({ mode: 'custom', customText: 'x'.repeat(24) }, 'a')).customText.length, 24);
    assert.deepEqual(await bootText.saveBootSettings({ mode: 'dems', customText: '' }, 'a'), { mode: 'dems', customText: '' });
});

test('markup stays plain text', async () => {
    const saved = await bootText.saveBootSettings({ mode: 'custom', customText: '<b>x</b>' }, 'a');
    assert.equal(bootText.resolveBootText(saved, 'Gilde'), '<b>x</b>');
});
