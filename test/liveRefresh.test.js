const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { loadFrontendModules, REPO_ROOT } = require('./helpers');

async function environment() {
    const timers = new Map(), pending = [], statuses = [], changes = [], denied = [];
    let clock = 0, next = 0;
    const window = new EventTarget();
    const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    window.location = { hash: '#event/a' };
    window.navigator = { onLine: true };
    const context = vm.createContext({
        AbortController, window, document, Date: { now: () => clock },
        setTimeout(fn, ms) { timers.set(++next, { fn, at: ms + clock }); return next; },
        clearTimeout(id) { timers.delete(id); },
        fetch(url, options) { return new Promise(resolve => pending.push({ url, options, resolve })); }
    });
    const loader = await loadFrontendModules(path.join(REPO_ROOT, 'public/js/core/live-refresh.js'), context);
    const { watchLive, stopLiveRefresh } = loader.get('live-refresh.js');
    function start(route = 'a') {
        return watchLive('/' + route, {
            apply: data => changes.push(data), status: value => statuses.push(value),
            denied: code => denied.push(code), interval: 10000
        });
    }
    const emit = type => (type === 'visibilitychange' ? document : window).dispatchEvent(new Event(type));
    function advance(ms) {
        clock += ms;
        for (const [id, timer] of timers) if (timer.at <= clock) { timers.delete(id); timer.fn(); }
    }
    async function answer(index, status, value, etag = 'v1', retry = '30') {
        pending[index].resolve({
            ok: status === 200, status, json: async () => value,
            headers: { get: key => key.toLowerCase() === 'etag' ? etag : retry }
        });
        await new Promise(resolve => setImmediate(resolve));
    }
    return { start, stopLiveRefresh, timers, pending, statuses, changes, denied, window, document, emit, advance, answer };
}

test('ten route changes leave a single conditional poll and late replies cannot update another detail', async () => {
    const env = await environment();
    for (let i = 0; i < 10; i++) env.start();
    assert.equal(env.timers.size, 1);
    env.advance(10000);
    env.emit('focus');
    assert.equal(env.pending.length, 1);
    env.window.location.hash = '#event/b';
    env.start('b');
    assert.equal(env.pending[0].options.signal.aborted, true);
    await env.answer(0, 200, 'A');
    env.emit('focus');
    await env.answer(1, 200, 'B');
    assert.deepEqual(env.changes, ['B']);
    env.advance(10000);
    assert.equal(env.pending[2].options.headers['If-None-Match'], 'v1');
    await env.answer(2, 304, null);
    env.advance(10000);
    await env.answer(3, 200, 'duplicate B', 'v1');
    assert.deepEqual(env.changes, ['B']);
    env.stopLiveRefresh();
    env.emit('focus');
    assert.equal(env.timers.size, 0);
    assert.equal(env.pending.length, 4);
});

test('hidden and offline tabs pause, focus resumes, rate limits survive focus and access failures stop polling', async () => {
    for (const code of [401, 403, 404]) {
        const env = await environment();
        env.start();
        env.document.visibilityState = 'hidden';
        env.emit('visibilitychange');
        env.advance(90000);
        assert.equal(env.pending.length, 0);
        env.document.visibilityState = 'visible';
        env.window.navigator.onLine = false;
        env.emit('offline');
        assert.match(env.statuses.at(-1), /offline/i);
        env.window.navigator.onLine = true;
        env.emit('online');
        await env.answer(0, 429);
        assert.match(env.statuses.at(-1), /viele Anfragen/);
        env.emit('focus');
        env.advance(29999);
        assert.equal(env.pending.length, 1);
        env.advance(1);
        await env.answer(1, code);
        assert.match(env.statuses.at(-1), /anmelden|Zugriff|verfügbar/);
        assert.deepEqual(env.denied, [code]);
        env.emit('focus');
        assert.equal(env.timers.size, 0);
    }
});
