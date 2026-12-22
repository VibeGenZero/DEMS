const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./communityExtensionsFixture');
const { toPluginEvent } = require('../plugin-sdk/hooks');
const plugin = require('../plugins/event-gallery/server');

test('privacy changes immediately hide album, direct files, previews and submissions while preserving moderation', async () => {
    const f = fixture(plugin, 'galleryprivacy');
    const app = f.start();
    const source = { status: 'archived', title: 'Vertraulicher Termin' };
    const eventId = 'event';
    const id = 'approved';
    const userId = f.member.id;
    f.events.push(toPluginEvent(eventId, source));
    f.registrations.push({ userId, eventId, status: 'accepted' });
    await f.data.set('images', id, { userId, eventId, alt: 'Interne Aufnahme', status: 'approved', audience: 'members' });
    await f.data.set('files', id, { userId, data: 'full', preview: 'small' });
    const albums = user => app.call('get', '/albums', user);
    const image = (user, suffix = '') => app.call('get', '/images/:id' + suffix, user, {}, { id });
    assert.equal(await image(f.other), 'full');
    for (const flag of [{ private: true }, { isPrivate: true }, { hidden: true }, { visibility: 'private' }]) {
        f.events[0] = toPluginEvent(eventId, { ...source, ...flag });
        for (const viewer of [f.member, f.other]) {
            assert.deepEqual(await albums(viewer), { albums: [], queue: [] });
            await assert.rejects(image(viewer), { status: 404 });
            await assert.rejects(image(viewer, '/preview'), { status: 404 });
        }
        await assert.rejects(app.call('post', '/albums/:eventId', f.member,
            { alt: 'Bild', audience: 'members' }, { eventId }), { status: 403 });
        await assert.rejects(app.call('delete', '/images/:id', f.other, {}, { id }), { status: 404 });
        assert.equal(await image(f.admin), 'full');
        assert.equal((await albums(f.admin)).albums[0].title, source.title);
    }
    f.events[0] = toPluginEvent(eventId, source);
    assert.equal(await image(f.other, '/preview'), 'small');
    app.ctx.media = { prepare: async () => {
        f.events[0] = toPluginEvent(eventId, { ...source, private: true });
        return { data: 'full', preview: 'small' };
    } };
    await assert.rejects(app.call('post', '/albums/:eventId', f.member,
        { alt: 'Bild', audience: 'members' }, { eventId }), { status: 403 });
    await app.call('delete', '/images/:id', f.member, {}, { id });
    assert.deepEqual(await f.data.list('images'), []);
    assert.deepEqual(await f.data.list('files'), []);
});
