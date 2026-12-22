const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startPluginServer, loginAt } = require('./pluginTestServer');

let server, admin, member, other;
before(async () => {
    server = await startPluginServer();
    [admin, member, other] = await Promise.all(['admin', 'member', 'newbie'].map(id => loginAt(server.baseUrl, id)));
});
after(() => server?.stop());

async function json(res, status = 200) {
    assert.equal(res.status, status, await res.clone().text());
    return res.json();
}
async function toggle(id, enabled) {
    return json(await admin.send('PUT', '/api/admin/plugins/' + id + '/enabled', { enabled }));
}
async function begin(id, route) {
    const path = '/api/plugins/' + id + route;
    await json(await member.request(path), 404);
    await toggle(id, true);
    await json(await fetch(server.baseUrl + path), 401);
}
async function cycle(id, route) {
    await toggle(id, false);
    await begin(id, route);
}
const dates = { start: '2021-10-10T09:00', end: '2099-12-10T18:00' };

test('challenges start disabled, require admin writes and preserve the group projection across reactivation', async () => {
    const path = '/api/plugins/challenges/goals';
    await begin('challenges', '/goals');
    const body = { ...dates, title: 'Gemeinsam starten', audience: 'community', target: 20,
        type: 'checkins', active: true, notify: false };
    await json(await member.send('POST', path, body), 403);
    const { id } = await json(await admin.send('POST', path, body));
    await json(await member.send('PUT', path + '/' + id, { active: false }), 403);
    await cycle('challenges', '/goals');
    const result = await json(await member.request(path));
    assert.equal(result.goals[0].title, body.title);
    assert.equal(result.events, undefined);
    await json(await admin.send('PUT', path + '/' + id, { active: false }));
    assert.deepEqual((await json(await member.request(path))).goals, []);
});

const gallery = '/api/plugins/event-gallery';
async function upload(client, audience = 'participants', alt = 'Sonniger Hügel', file) {
    const { token } = await json(await client.request('/api/csrf-token'));
    const bytes = file || await require('sharp')({ create: { width: 720, height: 160, channels: 3, background: 'blue' } })
        .withMetadata().png().toBuffer();
    return client.request(gallery + '/albums/dev-event-past', {
        method: 'POST',
        headers: { 'X-CSRF-TOKEN': token, 'Content-Type': 'image/png', 'X-Media-Alt': encodeURIComponent(alt),
            'X-Media-Audience': audience },
        body: bytes
    });
}
test('gallery: approval gates the album, preview and full file with identical rules, including after reactivation and withdrawal', async () => {
    await begin('event-gallery', '/albums');
    const peer = await loginAt(server.baseUrl, 'raider');
    await json(await upload(other), 403);
    await json(await upload(member, 'public'), 400);
    await json(await upload(member, 'members', ''), 400);
    await json(await upload(member, 'members', 'Bad', Buffer.from('not a picture')), 400);
    const { id } = await json(await upload(member));
    const image = gallery + '/images/' + id;
    const queued = await json(await admin.request(gallery + '/albums'));
    assert.equal(queued.queue[0].alt, 'Sonniger Hügel');
    const albums = async client => json(await client.request(gallery + '/albums'));
    for (const client of [other, peer]) {
        assert.doesNotMatch(JSON.stringify(await albums(client)), /Sonniger Hügel/);
        for (const suffix of ['', '/preview']) await json(await client.request(image + suffix), 404);
        await json(await client.send('PUT', image, { status: 'approved' }), 403);
        await json(await client.send('DELETE', image), 403);
    }
    for (const client of [member, admin]) {
        for (const suffix of ['', '/preview']) {
            const response = await client.request(image + suffix);
            assert.equal(response.status, 200);
            assert.match(response.headers.get('cache-control'), /no-store/);
            const meta = await require('sharp')(Buffer.from(await response.arrayBuffer())).metadata();
            assert.equal(meta.format, 'webp');
            assert.equal(meta.width, suffix ? 360 : 720);
            assert.equal(meta.exif, undefined);
        }
    }
    await json(await admin.send('PUT', image, { status: 'approved' }));
    await json(await admin.send('PUT', image, { status: 'rejected' }), 409);
    await toggle('event-gallery', false);
    await json(await member.request(image), 404);
    await begin('event-gallery', '/albums');
    assert.match(JSON.stringify(await albums(peer)), /Sonniger Hügel/);
    assert.doesNotMatch(JSON.stringify(await albums(other)), /Sonniger Hügel/);
    assert.equal((await peer.request(image)).status, 200);
    await json(await other.request(image), 404);
    await json(await member.send('DELETE', image));
    for (const client of [peer, member, admin]) {
        assert.doesNotMatch(JSON.stringify(await albums(client)), /Sonniger Hügel/);
        for (const suffix of ['', '/preview']) await json(await client.request(image + suffix), 404);
    }
    const rejected = await json(await upload(member, 'members', 'Verworfen'));
    await json(await admin.send('PUT', gallery + '/images/' + rejected.id, { status: 'rejected' }));
    assert.doesNotMatch(JSON.stringify(await albums(peer)), /Verworfen/);
    assert.doesNotMatch(JSON.stringify(await albums(other)), /Verworfen/);
    await json(await peer.request(gallery + '/images/' + rejected.id + '/preview'), 404);
    const shared = await json(await upload(member, 'members', 'Freigegeben'));
    await json(await admin.send('PUT', gallery + '/images/' + shared.id, { status: 'approved' }));
    assert.match(JSON.stringify(await albums(other)), /Freigegeben/);
    await json(await admin.send('DELETE', gallery + '/images/' + shared.id));
    await json(await other.request(gallery + '/images/' + shared.id), 404);
});

test('applications preserve versions, isolate reviewers, deliver a status-only notice and delete the finished record', async () => {
    await begin('applications', '/overview');
    const reviewer = await loginAt(server.baseUrl, 'raider');
    const path = '/api/plugins/applications';
    const overview = async client => json(await client.request(path + '/overview'));
    const role = (await overview(admin)).roles.find(row => row.name === 'Raid-Team');
    assert.ok(role);
    const form = { ...dates, title: 'Testteam', reviewerRole: role.id, fields: [{ type: 'text', label: 'Motivation', required: true }] };
    await json(await member.send('POST', path + '/forms', form), 403);
    const { id } = await json(await admin.send('POST', path + '/forms', form));
    const submit = path + '/forms/' + id + '/apply';
    await json(await member.send('POST', submit, { version: 1, answers: {} }), 400);
    const { id: entry } = await json(await member.send('POST', submit, { version: 1, answers: { Motivation: 'Einzigartig' } }));
    await json(await admin.send('PUT', path + '/forms/' + id, { ...form, version: 1,
        fields: [{ ...form.fields[0], label: 'Warum?' }] }));
    await cycle('applications', '/overview');
    assert.equal((await overview(reviewer)).review[0].answers.Motivation, 'Einzigartig');
    assert.equal((await overview(member)).forms[0].version, 2);
    const item = path + '/entries/' + entry;
    const review = { revision: 1, note: 'Vertraulich', status: 'reviewing' };
    for (const client of [other, admin]) {
        assert.doesNotMatch(JSON.stringify(await overview(client)), /Einzigartig/);
        await json(await client.send('PUT', item, review), 403);
    }
    await json(await reviewer.send('PUT', item, review));
    const results = await Promise.all(['accepted', 'rejected'].map(status => reviewer.send('PUT', item,
        { revision: 2, status, feedback: 'Persönlich' })));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const mine = (await overview(member)).mine[0];
    assert.equal(mine.feedback, 'Persönlich');
    assert.equal(mine.note, undefined);
    assert.equal((await overview(reviewer)).review[0].note, 'Vertraulich');
    const inbox = (await json(await member.request('/api/user/notifications?category=plugin'))).items;
    assert.ok(inbox.length >= 1);
    assert.doesNotMatch(JSON.stringify(inbox), /Vertraulich|Persönlich|Einzigartig|Testteam/);
    const open = '/api/user/notifications/' + inbox[0].id + '/target';
    assert.deepEqual(await json(await member.request(open)), { type: 'plugin', id: 'applications' });
    await json(await other.send('DELETE', item), 403);
    await json(await member.send('DELETE', item));
    assert.deepEqual((await overview(reviewer)).review, []);
    assert.deepEqual((await overview(member)).mine, []);
    await toggle('applications', false);
    await json(await member.request(open), 404);
});

test('member erasure while extensions are disabled purges private applications and both gallery variants', async () => {
    const owner = await loginAt(server.baseUrl, 'member');
    await toggle('event-gallery', true);
    await toggle('applications', true);
    const { id } = await json(await upload(owner, 'members', 'Mit dem Konto löschen'));
    const photo = gallery + '/images/' + id;
    await json(await admin.send('PUT', photo, { status: 'approved' }));
    assert.equal((await other.request(photo)).status, 200);
    const api = '/api/plugins/applications';
    const { id: formId } = await json(await admin.send('POST', api + '/forms', {
        ...dates, title: 'Kontolöschung', fields: [{ label: 'Titel', type: 'text', required: true }]
    }));
    await json(await owner.send('POST', api + '/forms/' + formId + '/apply', {
        version: 1, answers: { Titel: 'Nur für Prüfer' }
    }));
    const reviews = async () => (await json(await admin.request(api + '/overview'))).review;
    assert.ok((await reviews()).some(row => row.formId === formId));
    await toggle('event-gallery', false);
    await toggle('applications', false);
    await json(await owner.send('DELETE', '/api/user/account'));
    await toggle('event-gallery', true);
    await toggle('applications', true);
    assert.ok(!(await reviews()).some(row => row.formId === formId));
    for (const suffix of ['', '/preview']) await json(await admin.request(photo + suffix), 404);
    assert.doesNotMatch(JSON.stringify(await json(await other.request(gallery + '/albums'))), /Mit dem Konto löschen/);
});
