const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');

process.env.SQLITE_PATH = path.join(createTempDir('site-pages'), 'test.sqlite');
delete process.env.DATABASE_URL;
delete process.env.PGHOST;
const { db, doc, deleteDoc, setDoc } = require('../firebaseAdmin');
const { saveSiteDraft, getSiteDraft, getPublishedSite, publishSite, getSiteSnapshot, siteForViewer } = require('../utils/sitePages');

const intro = { id: 'intro', type: 'title', settings: { text: 'Start' }, visibility: 'public', order: 0 };
const draft = { revision: 0, mode: 'members', theme: {}, blocks: [intro] };

beforeEach(async () => {
    await deleteDoc(doc(db, 'sitePages', 'draft'));
    await deleteDoc(doc(db, 'sitePages', 'published'));
    await deleteDoc(doc(db, 'siteHistory', '2'));
});

test('a saved MiniPage keeps IDs across reordering and accepts only known settings and server metadata', async () => {
    const roleIds = ['110000000000000001'];
    const text = { id: 'news', type: 'text', settings: { text: 'Aktuelles' }, visibility: 'roles', roleIds, order: 1 };
    const saved = await saveSiteDraft({
        ...draft, updatedBy: 'a', theme: { scheme: 'dark', css: 'bad' }, script: 'bad',
        blocks: [
            { ...text, settings: { ...text.settings, html: 'bad' } },
            { ...intro, script: 'bad' }
        ]
    }, 'b');
    assert.deepEqual(saved.blocks, [intro, text]);
    assert.equal(saved.updatedBy, 'b');
    assert.deepEqual(saved.theme, { scheme: 'dark' });
    assert.ok(!JSON.stringify(await getSiteDraft()).includes('bad'));
    const moved = await saveSiteDraft({
        ...saved, blocks: [{ ...text, order: 0 }, { ...intro, order: 1 }]
    }, 'c');
    assert.deepEqual(moved.blocks.map(block => block.id), ['news', 'intro']);
});

test('invalid MiniPage content or revision never changes an existing draft', async () => {
    const saved = await saveSiteDraft(draft, 'a');
    for (const invalid of [
        { revision: '1' }, { revision: undefined }, { revision: -1 }, { revision: 1.5 },
        { mode: 'world' }, { theme: { scheme: 'invalid' } }, { blocks: [intro, intro] },
        { blocks: null }, { blocks: [null] }, { blocks: [{ ...intro, id: '' }] },
        { blocks: [{ ...intro, type: 'script' }] }, { blocks: [{ ...intro, order: -1 }] },
        { blocks: [{ ...intro, visibility: 'roles', roleIds: [] }] },
        { blocks: [{ ...intro, visibility: 'roles', roleIds: ['invalid'] }] },
        { blocks: [{ ...intro, visibility: 'everyone' }] },
        { blocks: [{ ...intro, settings: { text: 'X'.repeat(201) } }] },
        { blocks: [{ ...intro, type: 'text', settings: { text: 'X'.repeat(5001) } }] }
    ]) {
        await assert.rejects(saveSiteDraft({ ...saved, ...invalid }, 'b'), { status: 400 });
        assert.deepEqual(await getSiteDraft(), saved);
    }
});

test('only one concurrent publication can consume a draft revision', async () => {
    const saved = await saveSiteDraft(draft, 'a');
    const attempts = await Promise.allSettled([publishSite(saved.revision, 'b'), publishSite(saved.revision, 'c')]);
    const success = attempts.find(result => result.status === 'fulfilled');
    const conflict = attempts.find(result => result.status === 'rejected');
    assert.equal(conflict?.reason.status, 409);
    assert.deepEqual(await getSiteDraft(), success.value);
    assert.deepEqual(await getPublishedSite(), success.value);
    assert.deepEqual(await getSiteSnapshot(2), success.value);
});

test('a conflicting history record cannot be overwritten by publishing a draft', async () => {
    const saved = await saveSiteDraft(draft, 'a');
    const snapshot = { ...draft, revision: 2, updatedBy: 'previous' };
    await setDoc(doc(db, 'siteHistory', '2'), snapshot);
    await assert.rejects(publishSite(1, 'b'), { status: 409 });
    assert.deepEqual(await getSiteSnapshot(2), snapshot);
    assert.deepEqual(await getSiteDraft(), saved);
    assert.equal((await getPublishedSite()).mode, 'classic');
});

test('MiniPage links allow HTTPS imprints and direct Discord community invitations only', async () => {
    const block = (type, url) => ({ ...intro, type, settings: { url } });
    let revision = 0;
    for (const item of [block('discord', 'https://discord.gg/team'), block('discord', 'https://discord.com/invite/team'),
        block('imprint', 'https://example.org/impressum')]) {
        const saved = await saveSiteDraft({ ...draft, revision, blocks: [item] }, 'a');
        assert.deepEqual(saved.blocks, [item]);
        revision = saved.revision;
    }
    for (const item of [block('discord', 'https://discord.gg.evil.example/team'),
        block('discord', 'https://discord.com/login'), block('discord', 'https://discord.gg/x?a=b'),
        block('imprint', 'https://name:pw@example.org'), block('imprint', 'javascript:alert(1)')]) {
        await assert.rejects(saveSiteDraft({ ...draft, revision, blocks: [item] }, 'a'), { status: 400 });
    }
});

test('members-only pages require confirmed membership even for an existing session', () => {
    const page = { ...draft, blocks: [{ ...intro, visibility: 'members' }] };
    for (const user of [{ id: 'legacy' }, { id: 'left', isMember: false, roles: [] }]) {
        assert.deepEqual(siteForViewer(page, user), { mode: 'classic', blocks: [] });
    }
    const current = { id: 'member', isMember: true, roles: [] };
    assert.deepEqual(siteForViewer(page, current).blocks, [{ type: 'title', settings: intro.settings }]);
});
