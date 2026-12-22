const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./communityExtensionsFixture');
const { createContext } = require('../plugin-sdk/context');
function context(permissions = [], official = true, id = 'event-gallery', active = true) {
    return createContext({ entry: { id, official, manifest: { permissions, settings: [] } },
        host: { routes: [], active: () => active } });
}
test('gallery image routes and the image decoder require a grant, official identity and active plugin', async () => {
    const register = ctx => ctx.routes.post('/test', { access: 'member', image: true }, () => ({}));
    const none = context();
    assert.throws(() => register(none), /media:upload/);
    await assert.rejects(async () => none.media.prepare(new Uint8Array(9)), /media:upload/);
    const permission = ['media:upload'];
    for (const outside of [context(permission, false), context(permission, true, 'elsewhere')]) {
        assert.throws(() => register(outside), /Galerie/);
        await assert.rejects(async () => outside.media.prepare(new Uint8Array(9)), /Galerie/);
    }
    await assert.rejects(async () => context(permission, true, 'event-gallery', false).media.prepare(new Uint8Array(9)), /Galerie/);
    register(context(permission));
    assert.throws(() => context(permission).routes.delete('/test', { access: 'member', image: true }, () => {}), /GET|POST/);
});
