/** Pair keys stay internal. All relationship transitions and consent withdrawal share one queue. */
const { db, doc, collection, getDocs, query, where, writeBatch } = require('../firebaseAdmin');
const { createKeyedLock } = require('./keyedLock');
const lock = createKeyedLock();
const withContactLock = fn => lock('contacts', fn);
const contactRef = (a, b) => doc(db, 'communityContacts', [a, b].sort().join('_'));

async function relationships(userId) {
    const results = await Promise.all(['senderId', 'receiverId'].map(key =>
        getDocs(query(collection(db, 'communityContacts'), where(key, '==', userId)))));
    return results.flatMap(snap => snap.docs);
}

async function commitProfile(ref, profile, withdraw) {
    await withContactLock(async () => {
        const batch = writeBatch(db);
        batch.set(ref, profile);
        if (withdraw) {
            for (const edge of await relationships(ref.id)) {
                if (edge.data().state !== 'ended') batch.set(edge.ref, { ...edge.data(), state: 'ended', updatedAt: profile.updatedAt });
            }
        }
        await batch.commit();
    });
}

async function deleteContacts(userId, batch) {
    for (const edge of await relationships(userId)) batch.delete(edge.ref);
}

module.exports = { contactRef, relationships, withContactLock, commitProfile, deleteContacts };
