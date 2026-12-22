/**
 * Single-process express-session store. Keys are hashes of the cookie key.
 * Device references are separate, scoped to the account and unusable as cookies.
 * Writes and invalidations share the same per-document queue.
 */
const crypto = require('node:crypto');
const { Store } = require('express-session');
const { db, collection, doc, getDoc, getDocs, setDoc, writeBatch } = require('../firebaseAdmin');
const { createKeyedLock } = require('./keyedLock');

const SESSION_COLLECTION = 'sessions';
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const ACTIVITY_INTERVAL_MS = 10 * 60 * 1000;
const documentId = sid => crypto.createHash('sha256').update(sid).digest('hex');
const deviceReference = (userId, id) => crypto.createHash('sha256')
    .update(JSON.stringify(['device', userId, id])).digest('hex').slice(0, 32);
const sessionReference = (userId, sid) => deviceReference(userId, documentId(sid));
const ref = id => doc(db, SESSION_COLLECTION, id);
let defaultStore;

// This visible marker scopes a local read-only snapshot. No server route accepts it as authentication.
function setBrowserMarker(req, res) {
    if (!req.session?.user) return res.clearCookie('dems-browser');
    res.cookie('dems-browser', sessionReference(req.session.user.id, req.sessionID), {
        httpOnly: false, secure: process.env.NODE_ENV === 'production', sameSite: 'strict',
        expires: new Date(req.session.cookie.expires)
    });
}

function deviceType(agent) {
    if (/iPad|Tablet|Android(?!.*Mobile)/i.test(agent || '')) return 'tablet';
    if (/iPhone|iPod|Android|Mobile/i.test(agent || '')) return 'phone';
    return /Windows|Macintosh|Linux|CrOS/i.test(agent || '') ? 'desktop' : 'other';
}

function expiryOf(session) {
    const expires = session?.cookie?.expires;
    return new Date(expires ? new Date(expires).getTime() : Date.now() + DEFAULT_TTL_MS).toISOString();
}

function activeSession(entry) {
    if (!(Date.parse(entry?.expiresAt) > Date.now())) return null;
    try {
        const session = JSON.parse(entry.data);
        const expires = session?.cookie?.expires;
        if (expires && !(Date.parse(expires) > Date.now())) return null;
        return session || null;
    } catch { return null; }
}

class PersistentSessionStore extends Store {
    constructor({ pruneIntervalMs = DEFAULT_PRUNE_INTERVAL_MS } = {}) {
        super();
        this.cache = new Map(); // hashed id -> persisted representation
        this.retired = new Map();
        this.withLock = createKeyedLock();
        if (pruneIntervalMs > 0) {
            setInterval(() => {
                this.pruneExpired().catch(err => console.error('Session cleanup failed:', err.message));
            }, pruneIntervalMs).unref();
        }
    }

    get(sid, callback) {
        this.load(sid).then(session => callback(null, session), callback);
    }

    set(sid, session, callback = () => {}) {
        const id = documentId(sid);
        const data = JSON.stringify(session);
        const expiresAt = expiryOf(session);
        this.withLock(id, async () => {
            if (this.retired.has(id)) return;
            const entry = { data, expiresAt, updatedAt: new Date().toISOString() };
            await setDoc(ref(id), entry);
            this.cache.set(id, entry);
        }).then(() => callback(null), callback);
    }

    // Only called inside the per-document lock. No request writing an old
    // session can survive a process restart, so tombstones live in memory.
    async retire(id, entry) {
        // Even expired sessions can own a push subscription. Erase both atomically.
        let userId;
        try { userId = JSON.parse(entry?.data || '{}')?.user?.id; } catch { /* Corrupt row. */ }
        const batch = writeBatch(db);
        batch.delete(ref(id));
        if (userId) batch.delete(doc(db, 'pushDevices', deviceReference(userId, id)));
        await batch.commit();
        this.cache.delete(id);
        this.retired.set(id, Date.now() + DEFAULT_TTL_MS);
        if (userId) this.emit('retired', { userId, reference: deviceReference(userId, id) });
    }

    destroy(sid, callback = () => {}) {
        const id = documentId(sid);
        this.withLock(id, async () => this.retire(id, this.cache.get(id) || (await getDoc(ref(id))).data()))
            .then(() => callback(null), callback);
    }

    async load(sid) {
        const id = documentId(sid);
        return this.withLock(id, async () => {
            if (this.retired.has(id)) return null;
            const entry = this.cache.get(id) || (await getDoc(ref(id))).data();
            if (!entry) return null;
            const session = activeSession(entry);
            if (!session) {
                await this.retire(id, entry);
                return null;
            }
            this.cache.set(id, entry);
            return session;
        });
    }

    // Record authenticated application activity at most every ten minutes.
    // Never extend a cookie or resurrect a deleted record by touching it.
    async recordActivity(sid) {
        const id = documentId(sid);
        const due = entry => entry && !(Date.parse(entry.updatedAt) > Date.now() - ACTIVITY_INTERVAL_MS);
        if (!due(this.cache.get(id))) return;
        return this.withLock(id, async () => {
            const entry = this.cache.get(id);
            if (!due(entry) || !activeSession(entry)?.user?.id) return;
            const next = { ...entry, updatedAt: new Date().toISOString() };
            await setDoc(ref(id), next);
            this.cache.set(id, next);
        });
    }

    // Do not race a delayed opt-in against logout or remote revocation.
    async withCurrent(sid, userId, work) {
        const id = documentId(sid);
        return this.withLock(id, async () => {
            if (!userId || this.retired.has(id)) return false;
            const entry = this.cache.get(id) || (await getDoc(ref(id))).data();
            if (activeSession(entry)?.user?.id !== userId) return false;
            return work(deviceReference(userId, id), entry.expiresAt);
        });
    }

    async sessionsFor(userId, currentSid) {
        const snapshot = await getDocs(collection(db, SESSION_COLLECTION));
        const rows = [];
        const current = documentId(currentSid);
        for (const snap of snapshot.docs) {
            if (this.retired.has(snap.id)) continue;
            const entry = this.cache.get(snap.id) || snap.data();
            const session = activeSession(entry);
            if (!userId || session?.user?.id !== userId) continue;
            const device = ['phone', 'tablet', 'desktop'].includes(session.device) ? session.device : 'other';
            const activeAt = Number.isFinite(Date.parse(entry.updatedAt)) ? new Date(entry.updatedAt).toISOString() : null;
            rows.push({ reference: deviceReference(userId, snap.id), current: snap.id === current, device, activeAt });
        }
        return rows.sort((a, b) => Number(b.current) - Number(a.current) || (b.activeAt || '').localeCompare(a.activeAt || ''));
    }

    async removeMatching(matches) {
        const snapshot = await getDocs(collection(db, SESSION_COLLECTION));
        const rows = new Map(snapshot.docs.map(snap => [snap.id, snap.data()]));
        const ids = new Set([...rows.keys(), ...this.cache.keys()]);
        let removed = 0;
        for (const id of ids) {
            // Avoid one database round trip for every unrelated account.
            if (!matches(activeSession(this.cache.get(id) || rows.get(id)), id)) continue;
            await this.withLock(id, async () => {
                if (this.retired.has(id)) return;
                const entry = this.cache.get(id) || (await getDoc(ref(id))).data();
                if (entry && matches(activeSession(entry), id)) {
                    await this.retire(id, entry);
                    removed++;
                }
            });
        }
        return removed;
    }

    async revokeFor(userId, currentSid, target) {
        const current = documentId(currentSid);
        return this.removeMatching((session, id) => userId && session?.user?.id === userId && id !== current &&
            (target === 'others' || deviceReference(userId, id) === target));
    }

    async pruneExpired() {
        for (const [id, until] of this.retired) if (until <= Date.now()) this.retired.delete(id);
        return this.removeMatching(session => !session);
    }

    async destroyAll({ keepAdmins = false } = {}) {
        return this.removeMatching(session => !keepAdmins || session?.user?.isAdmin !== true);
    }
}

function sharedSessionStore() {
    if (!defaultStore) defaultStore = new PersistentSessionStore();
    return defaultStore;
}

module.exports = { PersistentSessionStore, sharedSessionStore, SESSION_COLLECTION, sessionReference, deviceType, setBrowserMarker };
