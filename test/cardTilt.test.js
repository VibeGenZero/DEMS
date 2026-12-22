const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { loadFrontendModules, REPO_ROOT } = require('./helpers');

async function loadTilt(context = {}) {
    const file = path.join(REPO_ROOT, 'public', 'js', 'events', 'card-tilt.js');
    return (await loadFrontendModules(file, vm.createContext(context))).get('card-tilt.js');
}

test('the card points toward the mouse and the local light stops at the card edges', async () => {
    const { cardPose } = await loadTilt();
    const box = { left: 30, top: 100, width: 360, height: 240 };
    const pose = (clientX, clientY) => ({ ...cardPose(box, { clientX, clientY }) });
    assert.deepEqual(pose(210, 220), { x: 180, y: 120, pitch: 0, yaw: 0 });
    const corner = pose(30, 100);
    assert.ok(corner.pitch > 0 && corner.pitch < 3);
    assert.ok(corner.yaw < 0 && corner.yaw > -3);
    assert.deepEqual(pose(20, 80), corner);
    assert.deepEqual(pose(500, 530), { x: 360, y: 240, pitch: -corner.pitch, yaw: -corner.yaw });
    const wide = cardPose({ ...box, width: 1200 }, { clientX: 1230, clientY: 100 });
    assert.ok(wide.yaw > 0 && wide.yaw < 1, 'wide list rows move only a little');
    assert.equal(cardPose({ ...box, width: 0 }, { clientX: 30, clientY: 100 }), null);
});

test('mouse rendering coalesces moves and a click before the next frame leaves the face untouched', async () => {
    const grid = {}, handlers = {}, frames = new Map(), values = new Map(), classes = new Set();
    let reads = 0, id = 0;
    const face = {
        style: { setProperty: (key, value) => values.set(key, value), removeProperty: key => values.delete(key) },
        classList: { add: name => classes.add(name), remove: name => classes.delete(name) }
    };
    const link = {
        querySelector: () => face,
        getBoundingClientRect() { reads++; return { left: 0, top: 0, width: 360, height: 240 }; }
    };
    const { initCardTilt } = await loadTilt({
        window: { addEventListener() {}, matchMedia: () => ({ matches: true, addEventListener() {} }) },
        MutationObserver: class { observe() {} },
        requestAnimationFrame(fn) { frames.set(id, fn); return id++; },
        cancelAnimationFrame(key) { frames.delete(key); }
    });
    initCardTilt({
        documentElement: { dataset: { motion: 'system' } },
        getElementById: () => ({ addEventListener(type, fn) { grid[type] = fn; } }),
        addEventListener(type, fn) { handlers[type] = fn; }
    });
    const move = (clientX, options = {}) => grid.pointermove({
        pointerType: 'mouse', isTrusted: true, target: { closest: () => link }, clientX, clientY: 40, ...options
    });
    for (const blocked of [{ isTrusted: false }, { buttons: 1 }, { pointerType: 'touch' }, { pointerType: 'pen' }]) move(1, blocked);
    assert.equal(frames.size, 0);
    move(10);
    handlers.pointerdown();
    assert.equal(frames.size, 0);
    assert.equal(reads, 0);
    move(20);
    move(30);
    assert.equal(frames.size, 1);
    const [frame, paint] = frames.entries().next().value;
    frames.delete(frame);
    paint();
    assert.equal(values.get('--card-x'), '30px');
    assert.equal(reads, 1);
    assert.equal(frames.size, 0, 'idle cards schedule no follow-up frames');
    move(50);
    handlers.click();
    assert.equal(frames.size + values.size + classes.size, 0);
});
