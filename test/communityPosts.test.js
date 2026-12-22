const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');
const { ROLE_ID, ROLES } = require('../dev/mockGuild');

process.env.SQLITE_PATH = path.join(createTempDir('community-posts'), 'test.sqlite');
delete process.env.DATABASE_URL;
delete process.env.PGHOST;
process.env.TIMEZONE = 'Europe/Berlin';
const { db, doc, getDoc, getDocs, setDoc, collection } = require('../firebaseAdmin');
const { savePost, listPosts, readablePost, publicNewsCards, publishDue, withdrawPost, onPostPublished } = require('../utils/communityPosts');

const member = { id: 'm', roles: [ROLE_ID.MEMBER] };
const article = {
    title: 'Neues vom Server', category: 'Turnier', summary: 'Anmeldung ab sofort', markdown: 'Interne Notiz',
    status: 'scheduled', scope: 'roles', roleIds: [ROLE_ID.MEMBER], publishLocal: '2031-12-10T20:00'
};
const early = new Date('2031-12-10T18:59:00Z');
const due = new Date('2031-12-10T19:00:00Z');

test('a scheduled article appears at 20:00 server time exactly once and only to its audience', async () => {
    const saved = await savePost(null, article, 'editor', ROLES, early);
    assert.equal(saved.publishedAt, due.toISOString());
    assert.equal(await readablePost(saved.id, member, early), null);
    assert.deepEqual((await listPosts(member, {}, early)).items, []);
    const [feed, direct] = await Promise.all([listPosts(member, {}, due), readablePost(saved.id, member, due), publishDue(due)]);
    assert.deepEqual(feed.items.map(item => item.id), [saved.id]);
    assert.equal(direct.status, 'published');
    await publishDue(due);
    const logs = (await getDocs(collection(db, 'auditLogs'))).docs.map(ref => ref.data());
    assert.equal(logs.filter(log => log.action === 'PUBLISH_SCHEDULED_POST' && log.targetId === saved.id).length, 1);
    assert.equal(await readablePost(saved.id, { id: 'm', roles: [] }, due), null);
    assert.deepEqual(await publicNewsCards(4, due), []);
});

test('public cards expose only explicit summaries and the feed prioritizes pins', async () => {
    const published = { ...article, scope: 'public', roleIds: [], status: 'published', pinned: true };
    const saved = await savePost(null, published, 'editor', ROLES, early);
    const cards = await publicNewsCards(4, due);
    assert.deepEqual(cards, [{ id: saved.id, title: published.title, summary: published.summary,
        category: published.category, image: null, publishedAt: early.toISOString() }]);
    assert.equal((await listPosts(member, {}, due)).items[0].id, saved.id);
    assert.equal((await getDoc(doc(db, 'communityPosts', saved.id))).data().markdown, article.markdown);
});

test('bad dates, roles, private images and implicit public summaries are refused', async () => {
    for (const patch of [
        { publishLocal: '2031-12-09T12:00' }, { publishLocal: '2032-03-28T02:30' }, { roleIds: [] },
        { roleIds: ['123'] }, { scope: 'public', roleIds: [], summary: '' }, { imageId: 'private' }
    ]) {
        await assert.rejects(savePost(null, { ...article, ...patch }, 'editor', ROLES, early), { status: 400 });
    }
});

test('only publication creates an optional private notice, and delivery hooks receive ordered changes', async t => {
    const calls = [];
    t.after(onPostPublished(({ type, post }) => {
        calls.push([type, post.version]);
        post.title = 'Mutated';
    }));
    await setDoc(doc(db, 'users', 'recipient'), { id: 'recipient' });
    const data = { ...article, scope: 'members', roleIds: [], status: 'draft', notify: true };
    const first = await savePost(null, data, 'editor', ROLES, early);
    const notifications = () => getDocs(collection(db, 'notifications'));
    assert.equal((await notifications()).size, 0);
    const publish = { ...data, status: 'published', version: 1 };
    const post = await savePost(first.id, publish, 'editor', ROLES, early);
    assert.equal(post.title, article.title);
    await savePost(first.id, { ...publish, version: 2, notify: false }, 'editor', ROLES, due);
    await withdrawPost(first.id, 3, 'editor');
    assert.deepEqual(calls, [['published', 2], ['updated', 3], ['withdrawn', 4]]);
    for (let i = 0; i < 20 && !(await notifications()).size; i++) await new Promise(resolve => setTimeout(resolve, 10));
    const notices = (await notifications()).docs;
    assert.equal(notices.length, 1);
    assert.deepEqual(notices[0].data().target, { type: 'news', id: first.id });
    assert.ok(!notices[0].data().message.includes(post.title));
});
