const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const mockGuild = require('../dev/mockGuild');
const submissionRules = require('../plugins/event-submissions/rules');

// loadtest/ is run by k6 as ES modules; lib/rules.js has no k6 import, so Node can load it too
const loadRules = () => import(pathToFileURL(path.join(__dirname, '..', 'loadtest', 'lib', 'rules.js')).href);

const SLOT_CAPACITY_MAX = 100;
const MAX_SLOTS = 10;

test('the load-test limits equal the ones of the server and the plugin', async () => {
    const rules = await loadRules();
    assert.equal(rules.LOAD_USER_MAX, mockGuild.LOAD_USER_MAX);
    assert.equal(rules.MAX_OPEN_IDEAS, submissionRules.MAX_OPEN);
    assert.deepEqual([...rules.OPEN_IDEA_STATUSES], [...submissionRules.OPEN_STATUSES]);
});

test('the raid slots of the rush stay within the slot editor limits for every capacity', async () => {
    const { raidSlots } = await loadRules();
    for (const capacity of [3, 10, 50, 143, 144, 300, 999, 1000, 5000]) {
        const slots = raidSlots(capacity);
        assert.ok(slots.length <= MAX_SLOTS, `${capacity}: ${slots.length} slots`);
        assert.equal(new Set(slots.map(slot => slot.name.toLowerCase())).size, slots.length, `${capacity}: names unique`);
        for (const slot of slots) {
            assert.ok(Number.isInteger(slot.capacity) && slot.capacity >= 1 && slot.capacity <= SLOT_CAPACITY_MAX, `${capacity}: ${slot.name} ${slot.capacity}`);
            assert.ok(['tank', 'heal', 'dps'].includes(slot.role), slot.role);
        }
        const total = slots.reduce((sum, slot) => sum + slot.capacity, 0);
        assert.equal(total, Math.min(capacity, MAX_SLOTS * SLOT_CAPACITY_MAX), `${capacity}: total ${total}`);
        for (const role of ['tank', 'heal', 'dps']) {
            assert.ok(slots.some(slot => slot.role === role), `${capacity}: no ${role} slot`);
        }
    }
});

test('the documented rush example CAPACITY=300 gets a scarce tank and a split damage role', async () => {
    const { raidSlots } = await loadRules();
    const slots = raidSlots(300);
    const of = (role) => slots.filter(slot => slot.role === role).reduce((sum, slot) => sum + slot.capacity, 0);
    assert.deepEqual([of('tank'), of('heal'), of('dps')], [30, 60, 210]);
    assert.deepEqual(slots.filter(slot => slot.role === 'dps').map(slot => slot.name), ['Schaden', 'Schaden 2', 'Schaden 3']);
});

test('k6 durations with several units are read in full', async () => {
    const { durationSeconds } = await loadRules();
    assert.equal(durationSeconds('3m'), 180);
    assert.equal(durationSeconds('90s'), 90);
    assert.equal(durationSeconds('1h'), 3600);
    assert.equal(durationSeconds('1h30m'), 5400);
    assert.equal(durationSeconds('2m30s'), 150);
    assert.equal(durationSeconds('1h0m5s'), 3605);
    assert.equal(durationSeconds('500ms'), 1);
    for (const invalid of ['', 'abc', '3x', '1h 30m', 'm5']) {
        assert.equal(durationSeconds(invalid, 180), 180, invalid);
    }
});

test('the registration state follows the server after a lost answer', async () => {
    const { registeredAfter } = await loadRules();
    // Answer arrived: the toggle worked
    assert.equal(registeredAfter(false, 200), true);
    assert.equal(registeredAfter(true, 200), false);
    // Answer lost or refused: the own registration decides
    assert.equal(registeredAfter(false, 0, { status: 200, registered: true }), true);
    assert.equal(registeredAfter(true, 504, { status: 200, registered: false }), false);
    assert.equal(registeredAfter(false, 400, { status: 200, registered: false }), false);
    // Nothing known: keep the old state, the next round asks again
    assert.equal(registeredAfter(true, 0, { status: 0 }), true);
    assert.equal(registeredAfter(false, 500), false);
});

test('ideas in planning count towards the open-idea limit', async () => {
    const { countOpenIdeas } = await loadRules();
    assert.equal(countOpenIdeas([{ status: 'open' }, { status: 'planning' }, { status: 'done' }, { status: 'rejected' }]), 2);
    assert.equal(countOpenIdeas(null), 0);
});

test('mock measurements use the nearest-rank p95 and count the transfer size of actual local requests only', () => {
    const { summarize } = require('../loadtest/measure.cjs');
    const timings = Array.from({ length: 20 }, (_, index) => ({ duration: index + 1, bytes: 42 }));
    const result = summarize(timings.reverse());
    assert.deepEqual(result, { requests: 20, medianMs: 10, p95Ms: 19, bytes: 840 });
    assert.throws(() => summarize([]));
});
