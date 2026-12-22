const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir } = require('./helpers');
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = path.join(createTempDir('publication'), 'events.sqlite');
const { db, doc, setDoc, getDoc, updateDoc } = require('../firebaseAdmin');
const { schedulePublication, processPublication, runPublications } = require('../utils/eventPublication');

const now = new Date('2031-02-01T10:00:00Z');
const at = new Date('2031-02-01T10:30:00Z');
const channelId = '120000000000000002';
const event = { title: 'Freitag', status: 'draft', startDate: '2031-02-01T11:00:00Z' };
const options = { at: at.toISOString(), timeZone: 'Europe/Berlin', channelId, announce: true };
const ref = id => doc(db, 'events', id);
const read = async id => (await getDoc(ref(id))).data();
async function seed(id) {
    await setDoc(ref(id), { ...event, publication: schedulePublication(event, options, 'manager', now) });
}

test('overlapping scheduler passes and restart publish once, never before the release', async () => {
    await seed('single');
    let sends = 0;
    const announce = async (id, actor, args) => {
        assert.equal(id, 'single');
        assert.equal(actor, 'manager');
        assert.equal(args.channelId, channelId);
        sends++;
        return { ok: true, sent: { messageId: 'message' } };
    };
    await processPublication('single', { now, announce });
    assert.equal((await read('single')).status, 'draft');
    await Promise.all([processPublication('single', { now: at, announce }), processPublication('single', { now: at, announce })]);
    await runPublications({ now: at, announce, recover: true });
    const data = await read('single');
    assert.equal(sends, 1);
    assert.equal(data.status, 'active');
    assert.equal(data.publication.state, 'published');
    assert.equal(data.releaseDelivery.state, 'sent');
});

test('refusals and uncertain delivery never trigger an automatic resend or hide the web event', async () => {
    for (const [id, send] of [['offline', async () => ({ ok: false, error: 'Offline' })], ['uncertain', async () => { throw Error('timeout'); }]]) {
        await seed(id);
        await processPublication(id, { now: at, announce: send });
        const saved = await read(id);
        assert.equal(saved.status, 'active');
        assert.equal(saved.releaseDelivery.state, id === 'offline' ? 'failed' : 'unknown');
    }
    await updateDoc(ref('uncertain'), { releaseDelivery: { state: 'sending' } });
    let count = 0;
    await runPublications({ recover: true, now: at, announce: async () => { count++; } });
    assert.equal((await read('uncertain')).releaseDelivery.state, 'unknown');
    assert.equal(count, 0);
});

test('a private import invalidates a schedule even after initial validation', async () => {
    await seed('hidden');
    await updateDoc(ref('hidden'), { isPrivate: true });
    let sent = 0;
    await processPublication('hidden', { now: at, announce: async () => { sent++; } });
    assert.equal(sent, 0);
    const result = await read('hidden');
    assert.equal(result.status, 'draft');
    assert.equal(result.publication.state, 'missed');
    assert.throws(() => schedulePublication({ ...event, hidden: true }, options, 'm', now));
});

test('validate times, channel and draft state. Cancelled or stale schedules stay inactive', async () => {
    for (const patch of [{ at: '2031-02-01T10:30' }, { at: event.startDate }, { at: now.toISOString() },
        { timeZone: 'Mond/Nord' }, { channelId: 'unknown' }, { announce: 1 }, { extra: 'x' }]) {
        assert.throws(() => schedulePublication(event, { ...options, ...patch }, 'm', now));
    }
    for (const patch of [{ title: ' ' }, { status: 'active' }, { startDate: '' }]) {
        assert.throws(() => schedulePublication({ ...event, ...patch }, options, 'm', now));
    }
    for (const id of ['cancelled', 'late']) {
        await seed(id);
        if (id === 'cancelled') await updateDoc(ref(id), { publication: { state: 'cancelled' } });
        await processPublication(id, { now: id === 'late' ? new Date(event.startDate) : at });
        assert.equal((await read(id)).status, 'draft');
    }
});
