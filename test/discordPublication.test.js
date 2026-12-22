const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(createTempDir('discord-publication'), 'test.sqlite');
require('../bot');
const { savePost, withdrawPost } = require('../utils/communityPosts');
const { startNewsMirror, newsReceipt, mirrorPost } = require('../utils/newsMirror');
const { renderMessage, validateMessage } = require('../utils/messageTemplates');
const { syncPublication } = require('../utils/discordDelivery');

const input = { title: 'Runde', summary: 'Start am Freitag', markdown: 'VERTRAULICH', scope: 'public', status: 'published',
    category: 'Spiel', discordChannelId: '120000000000000002', discordApproved: true };

test('preview never sends, two corrections update the original id, withdrawal removes the excerpt', async () => {
    const calls = [];
    const publish = async data => {
        calls.push(data);
        return { ok: true, messageId: data.messageId || 'first' };
    };
    const stop = startNewsMirror(publish);
    try {
        const preview = renderMessage('community', '', { 'post.title': input.title, 'post.summary': input.summary, 'post.url': 'URL' });
        assert.match(preview, /Start am Freitag/);
        assert.equal(calls.length, 0);
        let post = await savePost(null, input, 'admin', []);
        for (const summary of ['erste Korrektur', 'zweite Korrektur']) {
            post = await savePost(post.id, { ...post, summary }, 'admin', []);
        }
        assert.equal(calls.length, 3);
        assert.equal(calls.filter(item => !item.messageId).length, 1);
        assert.equal(calls[2].messageId, 'first');
        assert.match(calls[2].content, /zweite Korrektur/);
        assert.doesNotMatch(JSON.stringify(calls), /VERTRAULICH/);
        await withdrawPost(post.id, post.version, 'admin');
        assert.equal(calls[3].messageId, 'first');
        assert.doesNotMatch(calls[3].content, /Korrektur/);
        assert.equal((await newsReceipt(post.id)).state, 'withdrawn');
    } finally { stop(); }
});

test('protected posts, missing authorization or unknown variables cannot create wider messages', async () => {
    let calls = 0;
    const publish = async () => { calls++; };
    for (const update of [{ scope: 'members' }, { scope: 'roles', roleIds: ['r'] }, { discordApproved: false }, { status: 'draft' }]) {
        await mirrorPost({ ...input, id: 'secret', ...update }, publish);
    }
    assert.equal(calls, 0);
    assert.throws(() => validateMessage('reminder', 'Hallo {post.title}'), /post.title/);
    for (const banned of ['@everyone', '@here', '<@&1234>', 'x'.repeat(2001)]) {
        assert.throws(() => validateMessage('community', banned));
    }
    const message = renderMessage('community', '{post.summary}', { 'post.summary': '@everyone <@123> {post.title}', 'post.title': 'Private' });
    assert.doesNotMatch(message, /@everyone|<@123>|Private/);
});

test('one target, no fallback after missing permissions, explicit retry keeps the original ID', async () => {
    const args = { key: 'test', channelId: input.discordChannelId, content: 'Erste Ausgabe' };
    let calls = 0;
    const publish = async () => { calls++; return { ok: true, messageId: 'one' }; };
    await Promise.all([syncPublication(args, publish), syncPublication(args, publish)]);
    assert.equal(calls, 1);
    args.content = 'Zweite Ausgabe';
    const failed = await syncPublication(args, async () => ({ ok: false }));
    assert.equal(failed.state, 'failed');
    assert.equal(failed.messageId, 'one');
    const retried = await syncPublication(args, async ({ messageId }) => ({ ok: messageId === 'one', messageId }));
    assert.equal(retried.state, 'sent');
    await syncPublication({ ...args, key: 'lost' }, async () => { throw Error('timeout'); });
    const lost = await syncPublication({ ...args, key: 'lost' }, publish);
    assert.equal(lost.state, 'unknown');
    assert.equal(calls, 1);
});

test('the real publication helper checks current guild and channel access and disables all mentions', async () => {
    const { state } = require('../bot/client');
    const { ChannelType, PermissionsBitField } = require('discord.js');
    const { publishChannelText } = require('../bot/publishedMessages');
    const original = { client: state.client, isReady: state.isReady };
    const seen = [];
    let maySend = false;
    const channel = {
        type: ChannelType.GuildText, guildId: process.env.DISCORD_GUILD_ID,
        guild: { roles: { everyone: 'all' }, members: { me: 'self' } },
        permissionsFor: id => new PermissionsBitField(id === 'all' || !maySend
            ? PermissionsBitField.Flags.ViewChannel : PermissionsBitField.All),
        send: async data => { seen.push(data); return { id: 'one' }; }
    };
    const message = { channelId: input.discordChannelId, content: '@everyone' };
    state.client = { channels: { fetch: async () => channel } };
    try {
        state.isReady = false;
        assert.equal((await publishChannelText(message)).ok, false);
        state.isReady = true;
        assert.equal((await publishChannelText(message)).ok, false);
        maySend = true;
        channel.guildId = 'different';
        assert.equal((await publishChannelText(message)).ok, false);
        channel.guildId = process.env.DISCORD_GUILD_ID;
        assert.equal((await publishChannelText(message)).ok, true);
        assert.equal(seen.length, 1);
        assert.deepEqual(seen[0].allowedMentions, { parse: [] });
    } finally { Object.assign(state, original); }
});

test('restart reconciles approved and withdrawn news without duplicating successful or uncertain sends', async () => {
    const { reconcileNews } = require('../utils/newsMirror');
    assert.equal(typeof reconcileNews, 'function');
    const created = await savePost(null, input, 'admin', []);
    const attempts = [];
    const publish = async data => {
        attempts.push(data);
        return { ok: true, messageId: data.messageId || 'preserved' };
    };
    await reconcileNews(publish);
    await reconcileNews(publish);
    assert.equal(attempts.length, 1);
    await withdrawPost(created.id, created.version, 'admin');
    await reconcileNews(publish);
    assert.equal(attempts.at(-1).messageId, 'preserved');
    assert.equal((await newsReceipt(created.id)).state, 'withdrawn');
    const uncertain = await savePost(null, input, 'admin', []);
    await mirrorPost(uncertain, async () => ({ ok: false, uncertain: true }));
    await reconcileNews(publish);
    assert.equal(attempts.length, 2);
    assert.equal((await newsReceipt(uncertain.id)).state, 'unknown');
});
