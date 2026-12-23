const { test } = require('node:test');
const assert = require('node:assert/strict');
const { officialPlugin } = require('./officialPluginHelper');
const { register } = require('../plugins/custom-design/server');

const admin = { id: 'manager', isAdmin: true };
const draft = accent => ({ tokens: { dark: { accent } } });

test('a save during publication leaves the next design as a draft', { timeout: 5000 }, async () => {
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const app = officialPlugin(register, { theme: {
        async saveDraft() {},
        async publish() { entered.resolve(); await release.promise; }
    } });
    const save = color => app.request('put', '/draft', admin, draft(color));
    await save('#123456');
    const publish = app.request('post', '/publish', admin);
    await entered.promise;
    const later = save('#abcdef');
    await new Promise(setImmediate);
    release.resolve();
    await Promise.all([publish, later]);
    app.restart();
    const read = await app.request('get', '/', admin);
    assert.equal(read.published.tokens.dark.accent, '#123456');
    assert.equal(read.draft?.tokens.dark.accent, '#abcdef');
});

test('two simultaneous publishes consume the draft only once and a failure releases the queue', async () => {
    const app = officialPlugin(register, { theme: { async saveDraft() {}, async publish() {} } });
    const publish = () => app.request('post', '/publish', admin);
    await app.request('put', '/draft', admin, draft('#123456'));
    const results = await Promise.allSettled([publish(), publish()]);
    assert.deepEqual(results.map(r => r.reason?.status || r.status), ['fulfilled', 409]);
    assert.equal(app.audit.length, 1);
    await app.request('put', '/draft', admin, draft('#abcdef'));
    assert.equal((await publish()).published.tokens.dark.accent, '#abcdef');
});
