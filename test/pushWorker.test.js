const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function worker() {
    const handlers = {};
    const shown = [];
    const opened = [];
    const requests = [];
    let target = { type: 'event', id: 'public-1' };
    const self = {
        location: { origin: 'https://dems.test' },
        addEventListener(type, cb) { handlers[type] = cb; },
        registration: { async showNotification(title, opts) { shown.push({ title, ...opts }); } },
        clients: { async openWindow(path) { opened.push(path); } }
    };
    const fetch = async (url, opts) => {
        requests.push({ url, opts });
        return { ok: target !== false, json: async () => ({ target }) };
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../public/service-worker.js'), 'utf8'), { self, URL, fetch });
    async function trigger(type, data) {
        let work;
        handlers[type]({ ...data, waitUntil(task) { work = task; } });
        await work;
    }
    const push = value => trigger('push', { data: { json: () => value } });
    const click = notification => trigger('notificationclick', { notification: { ...notification, close() {} } });
    return { push, click, requests, shown, opened, resolve(value) { target = value; } };
}

const payload = { id: 'a'.repeat(64), grant: 'aab96e2f-ab59-4777-a0b0-6837cf352bbc' };

test('only neutral text reaches the lock screen; a revoked grant cannot open a destination', async () => {
    const scope = worker();
    await scope.push({ ...payload, message: 'Geheimes Treffen', href: 'https://private.example' });
    assert.equal(scope.shown.length, 1);
    assert.doesNotMatch(JSON.stringify(scope.shown), /Geheim|private\.example/);
    scope.resolve(false);
    await scope.click(scope.shown[0]);
    assert.deepEqual(scope.opened, []);
    assert.equal(scope.requests.length, 2);
    for (const { url, opts } of scope.requests) {
        assert.equal(url, '/api/user/push/' + payload.id);
        assert.equal(opts.headers['X-DEMS-Device'], payload.grant);
        assert.equal(opts.cache, 'no-store');
    }
    await scope.push(payload);
    assert.equal(scope.shown.length, 1);
});

test('push clicks resolve a fresh local target and reject forged input and external URLs', async () => {
    const scope = worker();
    await scope.push({ ...payload, id: '../other' });
    await scope.push(null);
    await scope.push({ ...payload, id: [payload.id] });
    await scope.push({ ...payload, grant: [payload.grant] });
    await scope.push({ ...payload, grant: '-'.repeat(36) });
    assert.equal(scope.requests.length, 0);
    await scope.push(payload);
    scope.resolve({ type: 'news', id: 'edited_1' });
    await scope.click(scope.shown[0]);
    assert.deepEqual(scope.opened, ['/#community/edited_1']);
    scope.resolve({ type: 'event', id: '//other.example/' });
    await scope.click(scope.shown[0]);
    assert.deepEqual(scope.opened, ['/#community/edited_1', '/#inbox']);
    for (const target of [{ type: 'event' }, { type: 'poll', id: null }, { type: ['event'], id: 'demo' },
        { type: 'plugin', id: ['title'] }]) {
        scope.resolve(target);
        await scope.click(scope.shown[0]);
        assert.equal(scope.opened.at(-1), '/#inbox');
    }
});
