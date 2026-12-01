const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontendApp } = require('./helpers');

// Pure helpers of the dot boot screen (public/js/core/boot-dots.js, design 2026-12-01)
const measure = (text, size) => text.length * size * 0.6;

test('the server answer wins, then the cache, then DEM_SYSTEM', async () => {
    const { app } = await loadFrontendApp({});
    assert.equal(app.chooseBootText({ boot: { text: 'Gilde' } }, 'Alt'), 'Gilde');
    assert.equal(app.chooseBootText(null, 'Alt'), 'Alt');
    assert.equal(app.chooseBootText({ boot: { text: '' } }, ''), 'DEM_SYSTEM');
    assert.equal(app.chooseBootText({}, undefined), 'DEM_SYSTEM');
    assert.equal(app.chooseBootText({ boot: { text: 42 } }, ''), 'DEM_SYSTEM');
});

test('the chosen text is remembered for the next start', async () => {
    const { app, localStorage } = await loadFrontendApp({});
    assert.equal(app.readCachedBootText(), '');
    app.writeCachedBootText('Raid Night HQ');
    assert.equal(localStorage.getItem('dems_boot_text'), 'Raid Night HQ');
    assert.equal(app.readCachedBootText(), 'Raid Night HQ');
});

test('a blocked storage never stops the boot', async () => {
    const { app } = await loadFrontendApp({}, { storage: 'throws' });
    assert.equal(app.readCachedBootText(), '');
    assert.doesNotThrow(() => app.writeCachedBootText('x'));
});

test('long texts get smaller but never below 24 px', async () => {
    const { app } = await loadFrontendApp({});
    assert.equal(app.fitFontSize(measure, 'DEM_SYSTEM', 800), 76);
    assert.equal(app.fitFontSize(measure, 'x'.repeat(40), 800), 32);
    assert.equal(app.fitFontSize(measure, 'x'.repeat(100), 800), 24);
});

test('a 100-character server name is clipped with an ellipsis', async () => {
    const { app } = await loadFrontendApp({});
    const clipped = app.clipToWidth(measure, 'x'.repeat(100), 24, 800);
    assert.ok(clipped.endsWith('…'), clipped);
    assert.ok(measure(clipped, 24) <= 800);
    assert.ok(clipped.length > 40, 'keeps as much as fits');
    assert.equal(app.clipToWidth(measure, 'DEM_SYSTEM', 76, 800), 'DEM_SYSTEM');
});

test('dots stay under 4000', async () => {
    const { app } = await loadFrontendApp({});
    assert.equal(app.sampleStep(1200, 10000), 3);
    assert.equal(app.sampleStep(375, 10000), 4);
    const step = app.sampleStep(1200, 100000);
    assert.ok(step >= 5 && 100000 / (step * step) <= 4000, String(step));
});

test('points follow the ink, DEM in the accent colour', async () => {
    const { app } = await loadFrontendApp({});
    const rgba = [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 255];
    // Objects of the app realm: compare their JSON
    assert.deepEqual(JSON.parse(JSON.stringify(app.samplePoints(rgba, 4, 1, 1, 2))), [
        { x: 0, y: 0, accent: true },
        { x: 1, y: 0, accent: true },
        { x: 3, y: 0, accent: false }
    ]);
    assert.equal(app.samplePoints(rgba, 4, 1, 2, Infinity).length, 1, 'every second pixel');
});

test('each dot eases home without overshoot', async () => {
    const { app } = await loadFrontendApp({});
    assert.equal(app.easeInOutCubic(0), 0);
    assert.equal(app.easeInOutCubic(0.5), 0.5);
    assert.equal(app.easeInOutCubic(1), 1);
    let last = 0;
    for (let k = 0; k <= 1.0001; k += 0.05) {
        const value = app.easeInOutCubic(Math.min(k, 1));
        assert.ok(value >= last && value <= 1, `k=${k}`);
        last = value;
    }
    assert.equal(app.dotProgress(0.2, 0.35), 0);
    assert.equal(app.dotProgress(1, 0.35), 1);
    assert.equal(app.dotProgress(1, 0), 1);
    assert.ok(app.dotProgress(0.5, 0) > 0 && app.dotProgress(0.5, 0) < 1);
});
