const { test } = require('node:test');
const assert = require('node:assert/strict');
const { officialPlugin } = require('./officialPluginHelper');

const owner = { id: 'alice' }, reviewer = { id: 'team' }, stranger = { id: 'outsider', isAdmin: true };
const create = { category: 'technik', text: 'Meine private Nachricht', requestId: 'creation-001' };

function setup() {
    const { register } = require('../plugins/support-tickets/server');
    let now = Date.UTC(2026, 11, 22), available = true, permitted = true, handle;
    const posts = [];
    const support = {
        register(fn) { handle = fn; },
        async access(id) { return { member: available ? true : null, team: available && permitted && id === reviewer.id }; },
        async signal(ticketId, messageId) {
            if (!available) return null;
            posts.push({ ticketId, messageId });
            return 'discord-' + messageId;
        }
    };
    const app = officialPlugin(ctx => register(ctx, () => now), { support });
    const createTicket = (payload = create) => app.request('post', '/tickets', owner, payload);
    const read = (user, id) => app.request('get', '/tickets/:id', user, {}, { id });
    const answer = (user, id, fields) => app.request('post', '/tickets/:id/messages', user, fields, { id });
    const change = (user, id, action) => app.request('put', '/tickets/:id', user, { action }, { id });
    return { app, posts, createTicket, read, answer, change, discord: input => handle(input),
        revoke() { permitted = false; }, offline() { available = false; }, days(n) { now += n * 86400000; } };
}

test('private Discord and website share an idempotent ticket history, notes never leave the team', async () => {
    const { createTicket, app, read, posts, discord, answer, change } = setup();
    const [one, again] = await Promise.all([createTicket(), createTicket()]);
    const { id } = one;
    assert.equal(again.id, id);
    assert.equal(posts.length, 1);
    assert.doesNotMatch(JSON.stringify(posts), /private Nachricht/);
    const assigned = await change(reviewer, id, 'claim');
    assert.equal(assigned.status, 'working');
    assert.equal(assigned.mine, true);
    const incoming = { action: 'reply', ticketId: id, userId: reviewer.id, messageId: '991234567891234567', text: 'Antwort via Discord' };
    await Promise.all([discord(incoming), discord(incoming)]);
    app.restart();
    await discord(incoming);
    assert.equal(posts.length, 1);
    const ticket = await read(owner, id);
    assert.deepEqual(ticket.messages.map(row => row.origin), ['web', 'discord']);
    assert.equal(ticket.messages[1].text, incoming.text);
    await answer(reviewer, id, { text: 'Geheime Notiz', internal: true, requestId: 'important-note' });
    assert.equal(posts.length, 1);
    assert.match(JSON.stringify(await read(reviewer, id)), /Geheime Notiz/);
    assert.doesNotMatch(JSON.stringify(await read(owner, id)), /Geheime Notiz/);
    assert.doesNotMatch(JSON.stringify(await discord({ action: 'view', ticketId: id, userId: reviewer.id })), /Geheime Notiz/);
    await assert.rejects(answer(owner, id, { text: 'X', internal: true, requestId: 'forged-note' }), { status: 403 });
    assert.doesNotMatch(JSON.stringify(app.audit), /private Nachricht|Geheime Notiz/);
});

test('a member replying privately in Discord signals the team once without relaying the text', async () => {
    const { createTicket, posts, discord, app } = setup();
    const { id } = await createTicket();
    const reply = { action: 'reply', ticketId: id, userId: owner.id, messageId: '991234567891234568', text: 'Meine Ergänzung' };
    await Promise.all([discord(reply), discord(reply)]);
    app.restart();
    await discord(reply);
    assert.equal(posts.length, 2);
    assert.equal(posts[1].ticketId, id);
    assert.notEqual(posts[1].messageId, posts[0].messageId);
    assert.doesNotMatch(JSON.stringify(posts), /Ergänzung/);
});

test('authorization is checked again for web and Discord, even after assignment or closure', async () => {
    const { createTicket, change, read, answer, revoke, discord } = setup();
    const { id } = await createTicket();
    await assert.rejects(read(stranger, id), { status: 404 });
    await assert.rejects(change(owner, id, 'claim'), { status: 403 });
    await change(reviewer, id, 'claim');
    await change(owner, id, 'close');
    await assert.rejects(answer(owner, id, { text: 'Test', requestId: 'late-message' }), { status: 409 });
    await assert.rejects(discord({ action: 'reply', ticketId: id, userId: reviewer.id, messageId: '901234567891234567', text: 'Verspätet' }), { status: 409 });
    await assert.rejects(change(owner, id, 'reopen'), { status: 403 });
    await change(reviewer, id, 'reopen');
    revoke();
    await assert.rejects(read(reviewer, id), { status: 404 });
    await assert.rejects(discord({ action: 'view', ticketId: id, userId: reviewer.id }), { status: 404 });
    assert.equal((await read(owner, id)).messages.length, 1);
});

test('an offline bot stores web requests internally, rejects former reviewers and limits submissions, erasure after 30 days', async () => {
    const { createTicket, change, read, offline, app, days, posts } = setup();
    offline();
    const { id, warning } = await createTicket();
    assert.match(warning, /intern/);
    assert.equal(posts.length, 0);
    await assert.rejects(read(reviewer, id), { status: 404 });
    await change(owner, id, 'close');
    await createTicket({ ...create, requestId: 'creation-002' });
    await createTicket({ ...create, requestId: 'creation-003' });
    await assert.rejects(createTicket({ ...create, requestId: 'creation-004' }), { status: 429 });
    days(31);
    await app.emit('clock.tick', {});
    assert.equal(await app.data.get('tickets', id), null);
    assert.equal((await app.data.list('tickets')).length, 2);
});

test('Discord creation reaches the owner exactly once, malformed input cannot impersonate another source', async () => {
    const { createTicket, read, discord, answer, app } = setup();
    const request = { action: 'create', category: 'event', userId: owner.id, text: 'Termin', messageId: '991234567891234567' };
    const created = await discord(request);
    assert.equal((await discord(request)).id, created.id);
    assert.equal((await app.data.list('tickets')).length, 1);
    await assert.rejects(createTicket({ ...create, userId: 'team' }), { status: 400 });
    await assert.rejects(answer(reviewer, created.id, { origin: 'discord', text: 'Test', requestId: 'spoofed-role' }), { status: 400 });
    assert.equal((await read(owner, created.id)).messages[0].origin, 'discord');
});
