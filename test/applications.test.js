const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./communityExtensionsFixture');
const plugin = require('../plugins/applications/server');

const input = {
    title: 'Neues Team', start: '2021-01-01T10:00', end: '2099-12-01T10:00', reviewerRole: 'moderators',
    fields: [{ label: 'Dein Spiel', type: 'text', required: true }]
};
const entry = { version: 1, answers: { 'Dein Spiel': 'Schach', unknown: 'discarded' } };

test('form snapshots survive field and reviewer changes, decisions are serialized and a note is never disclosed', async () => {
    const f = fixture(plugin, 'applicationsa');
    const app = f.start();
    const reviewer = { ...f.other, roles: ['moderators'] };
    const { id } = await app.call('post', '/forms', f.admin, input);
    await assert.rejects(app.call('post', '/forms/:id/apply', f.member, { version: 1 }, { id }), { status: 400 });
    const application = await app.call('post', '/forms/:id/apply', f.member, entry, { id });
    const params = { id: application.id };
    const next = { ...input, version: 1, fields: [{ ...input.fields[0], label: 'Neuer Name' }], reviewerRole: '' };
    await app.call('put', '/forms/:id', f.admin, next, { id });
    await assert.rejects(app.call('put', '/forms/:id', f.admin, next, { id }), { status: 409 });
    await assert.rejects(app.call('post', '/forms/:id/apply', f.other, entry, { id }), { status: 409 });
    const step = (user, status, revision, extra = {}) => app.call('put', '/entries/:id', user, { status, revision, ...extra }, params);
    await assert.rejects(step(f.admin, 'reviewing', 1), { status: 403 });
    await assert.rejects(step(f.other, 'reviewing', 1), { status: 403 });
    await assert.rejects(step(reviewer, 'accepted', 1), { status: 409 });
    await step(reviewer, 'reviewing', 1, { note: 'Intern' });
    const view = user => app.call('get', '/overview', user);
    const review = (await view(reviewer)).review[0];
    assert.deepEqual(review.fields, input.fields);
    assert.deepEqual(review.answers, { 'Dein Spiel': 'Schach' });
    assert.equal(review.note, 'Intern');
    assert.equal(review.version, 1);
    assert.equal((await view(f.member)).forms[0].fields[0].label, 'Neuer Name');
    assert.deepEqual((await view(f.other)).review, []);
    assert.deepEqual((await view(f.admin)).review, []);
    assert.deepEqual((await view(f.other)).mine, []);
    assert.doesNotMatch(JSON.stringify(await view(f.member)), /Intern|note|moderators/);
    const decisions = await Promise.allSettled(['accepted', 'rejected'].map(status =>
        step(reviewer, status, 2, { note: 'Geheim', feedback: 'Willkommen' })));
    assert.equal(decisions.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(decisions.find(result => result.status === 'rejected').reason.status, 409);
    const mine = (await f.start().call('get', '/overview', f.member)).mine[0];
    assert.equal(mine.feedback, 'Willkommen');
    assert.equal(mine.revision, 3);
    assert.equal(mine.note, undefined);
    assert.deepEqual(mine.answers, { 'Dein Spiel': 'Schach' });
    assert.doesNotMatch(JSON.stringify(f.messages), /Geheim|Intern|Willkommen|Schach|Neues Team/);
    assert.doesNotMatch(JSON.stringify(f.audits), /Geheim|Intern|Willkommen|Schach/);
    assert.equal(f.messages.filter(message => ['accepted', 'rejected'].includes(message.eventKey)).length, 1);
    for (const msg of f.messages) {
        assert.equal(msg.userId, f.member.id);
        assert.deepEqual(msg.target, { type: 'plugin' });
    }
    await assert.rejects(app.call('delete', '/entries/:id', f.other, {}, params), { status: 403 });
    await app.call('delete', '/entries/:id', f.member, {}, params);
    assert.deepEqual((await view(f.member)).mine, []);
    assert.deepEqual((await view(reviewer)).review, []);
    assert.deepEqual(await f.data.list('entries'), []);
});
test('half-open submission window, duplicate prevention, no self review and withdrawal before decision', async t => {
    const now = t.mock.method(Date, 'now', () => Date.parse(input.start + 'Z') - 1);
    const f = fixture(plugin, 'applicationsb');
    const app = f.start();
    const { id } = await app.call('post', '/forms', f.admin, { ...input, reviewerRole: '' });
    const apply = user => app.call('post', '/forms/:id/apply', user, entry, { id });
    await assert.rejects(apply(f.member), { status: 409 });
    now.mock.mockImplementation(() => Date.parse(input.start + 'Z'));
    const record = await apply(f.admin);
    await assert.rejects(apply(f.admin), { status: 409 });
    const params = { id: record.id };
    const step = status => app.call('put', '/entries/:id', f.admin, { status, revision: 1 }, params);
    await assert.rejects(step('reviewing'), { status: 403 });
    await assert.rejects(app.call('delete', '/entries/:id', f.admin, {}, params), { status: 409 });
    await step('withdrawn');
    assert.deepEqual((await app.call('get', '/overview', f.admin)).review, []);
    now.mock.mockImplementation(() => Date.parse(input.end + 'Z'));
    await assert.rejects(apply(f.member), { status: 409 });
    for (const patch of [{ fields: [] }, { reviewerRole: 'invalid' }, { end: input.start }, { title: '' }])
        await assert.rejects(app.call('post', '/forms', f.admin, { ...input, ...patch }), { status: 400 });
});
