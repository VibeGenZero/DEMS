/** Durable Discord message identity. Only harmless updates can be retried after an unknown result. */
const { createHash } = require('node:crypto');
const { db, doc, setDoc, getDoc } = require('../firebaseAdmin');
const { createKeyedLock } = require('./keyedLock');
const lock = createKeyedLock();
const receiptRef = key => doc(db, 'discordDeliveries', key);

async function deliveryReceipt(key) {
    return (await getDoc(receiptRef(key))).data() || null;
}

function syncPublication({ key, channelId, content, withdrawn = false, revision = null }, publish = require('../bot').publishChannelText) {
    return lock(key, async () => {
        const stored = await deliveryReceipt(key);
        if (stored?.messageId && channelId !== stored.channelId) return { ...stored, state: 'wrong_channel' };
        if (!stored?.messageId && ['sending', 'unknown'].includes(stored?.state)) return { ...stored, state: 'unknown' };
        const fingerprint = createHash('sha256').update(content).digest('hex');
        const done = withdrawn ? 'withdrawn' : 'sent';
        if (stored?.fingerprint === fingerprint && stored.state === done) {
            if (revision !== stored.revision) await setDoc(receiptRef(key), { ...stored, revision });
            return { ...stored, revision };
        }
        const item = { key, channelId, messageId: stored?.messageId || '', state: 'sending', updatedAt: new Date().toISOString(), fingerprint, revision };
        await setDoc(receiptRef(key), item);
        try {
            const result = await publish({ channelId, messageId: item.messageId, content });
            if (result?.ok && result.messageId) {
                item.messageId = result.messageId;
                item.state = done;
            } else item.state = result?.uncertain && !item.messageId ? 'unknown' : 'failed';
        } catch { item.state = item.messageId ? 'failed' : 'unknown'; }
        await setDoc(receiptRef(key), item);
        return item;
    });
}

module.exports = { deliveryReceipt, syncPublication };
