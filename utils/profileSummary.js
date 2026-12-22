/** Shared source for a member's own statistics and validation of earned badges. */
const { db, doc, getDoc } = require('../firebaseAdmin');
const { toPublicEvent, loadUserParticipations } = require('./eventUtils');
const { isHiddenEvent } = require('./eventListing');
const { pluginHost } = require('../plugin-sdk');
const { collectPluginBadges } = require('../plugin-sdk/profile');

/**
 * Profile badges of the switched-on plugins for one member; [] while the plugin host is not running.
 *
 * @param {string} userId -> The member whose profile is shown.
 * @returns {Promise<object[]>} -> Never rejects.
 */
async function pluginBadgesFor(userId) {
    let host;
    try {
        host = pluginHost();
    } catch {
        return [];
    }
    return collectPluginBadges({ userId, providers: host.profileProviders(), onError: host.reportError });
}

async function profileSummary(userId) {
    // ── Fetch registrations and guest places (#110) ──────────
    const entries = await loadUserParticipations(userId);
    const restricted = new Set();

    // Batch-load events
    const eventIds = new Set(entries.map(entry => entry.eventId).filter(Boolean));

    const eventMap = new Map();
    // Complete event data for the lists of the page; never sent as it is
    const eventsById = new Map();
    for (const eid of eventIds) {
        try {
            const eventSnap = await getDoc(doc(db, 'events', eid));
            if (eventSnap.exists()) {
                const event = eventSnap.data();
                if (event.status === 'draft' || isHiddenEvent(event)) {
                    restricted.add(eid);
                    continue;
                }
                eventMap.set(eid, toPublicEvent(eventSnap.id, event));
                eventsById.set(eid, event);
            }
        } catch { /* event may have been deleted */ }
    }

    // A guest place counts as Teilnahme and Check-in of the guest, not as their registration (#110)
    const participations = entries.filter(entry => !restricted.has(entry.eventId));
    const registrations = participations.map(entry => ({ ...entry, event: eventMap.get(entry.eventId) || null }));

    // Sort by createdAt desc
    registrations.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const ownWithEvents = registrations.filter(entry => !entry.asGuest);

    // ── Compute stats ────────────────────────────────────────
    const stats = {
        total: ownWithEvents.length,
        accepted: 0,
        pending: 0,
        rejected: 0,
        waitlisted: 0,
        // „Vielleicht“ answers (B-17)
        tentative: 0,
        checkedIn: 0
    };

    registrations.forEach(r => {
        if (r.status === 'accepted') stats.accepted++;
        else if (r.status === 'pending') stats.pending++;
        else if (r.status === 'rejected') stats.rejected++;
        else if (r.status === 'waitlisted') stats.waitlisted++;
        else if (r.status === 'tentative') stats.tentative++;
        if (r.checkedIn) stats.checkedIn++;
    });

    // ── Compute badges ───────────────────────────────────────
    const badges = [];

    //  Newcomer — first registration
    if (ownWithEvents.length >= 1) {
        badges.push({
            id: 'newcomer',
            name: 'Newcomer',
            description: 'Erste Registrierung',
            icon: 'bi-flower1',
            color: '#22c55e',
            unlocked: true
        });
    } else {
        badges.push({
            id: 'newcomer',
            name: 'Newcomer',
            description: 'Registriere dich für ein Event',
            icon: 'bi-flower1',
            color: '#22c55e',
            unlocked: false
        });
    }

    //  Early Bird — registered within 1h of event creation
    const hasEarlyBird = ownWithEvents.some(r => {
        if (!r.event || !r.createdAt || !r.event.createdAt) return false;
        const regTime = new Date(r.createdAt).getTime();
        const eventCreated = new Date(r.event.createdAt).getTime();
        return (regTime - eventCreated) <= (60 * 60 * 1000); // 1 hour
    });
    badges.push({
        id: 'early-bird',
        name: 'Early Bird',
        description: hasEarlyBird
            ? 'Innerhalb 1h nach Event-Erstellung registriert'
            : 'Registriere dich innerhalb 1h nach Event-Erstellung',
        icon: 'bi-sunrise',
        color: '#eab308',
        unlocked: hasEarlyBird
    });

    //  Regular — 5+ events accepted
    const acceptedCount = stats.accepted;
    badges.push({
        id: 'regular',
        name: 'Regular',
        description: acceptedCount >= 5
            ? `${acceptedCount} Events teilgenommen`
            : `${acceptedCount}/5 Events teilgenommen`,
        icon: 'bi-fire',
        color: '#f97316',
        unlocked: acceptedCount >= 5,
        progress: Math.min(acceptedCount / 5, 1)
    });

    //  Veteran — 10+ events
    badges.push({
        id: 'veteran',
        name: 'Veteran',
        description: acceptedCount >= 10
            ? `${acceptedCount} Events teilgenommen`
            : `${acceptedCount}/10 Events teilgenommen`,
        icon: 'bi-trophy',
        color: '#a855f7',
        unlocked: acceptedCount >= 10,
        progress: Math.min(acceptedCount / 10, 1)
    });

    //  Legend — 20+ events
    badges.push({
        id: 'legend',
        name: 'Legende',
        description: acceptedCount >= 20
            ? `${acceptedCount} Events teilgenommen`
            : `${acceptedCount}/20 Events teilgenommen`,
        icon: 'bi-star-fill',
        color: '#f59e0b',
        unlocked: acceptedCount >= 20,
        progress: Math.min(acceptedCount / 20, 1)
    });

    //  Perfect Attendance — 3+ events checked in
    badges.push({
        id: 'perfect-attendance',
        name: 'Perfect Attendance',
        description: stats.checkedIn >= 3
            ? `${stats.checkedIn} Events eingecheckt`
            : `${stats.checkedIn}/3 Events eingecheckt`,
        icon: 'bi-check-all',
        color: '#06b6d4',
        unlocked: stats.checkedIn >= 3,
        progress: Math.min(stats.checkedIn / 3, 1)
    });

    //  Streak Master — 3+ consecutive accepted events (by start date)
    const acceptedRegs = registrations
        .filter(r => r.status === 'accepted' && r.event?.startDate)
        .sort((a, b) => new Date(a.event.startDate) - new Date(b.event.startDate));
    let maxStreak = 0;
    let currentStreak = 0;
    for (let i = 0; i < acceptedRegs.length; i++) {
        if (i === 0) {
            currentStreak = 1;
        } else {
            const prev = new Date(acceptedRegs[i - 1].event.startDate);
            const curr = new Date(acceptedRegs[i].event.startDate);
            const daysDiff = (curr - prev) / (1000 * 60 * 60 * 24);
            currentStreak = daysDiff <= 30 ? currentStreak + 1 : 1;
        }
        maxStreak = Math.max(maxStreak, currentStreak);
    }
    badges.push({
        id: 'streak-master',
        name: 'Streak Master',
        description: maxStreak >= 3
            ? `${maxStreak} Events in Folge`
            : `${maxStreak}/3 Events in Folge`,
        icon: 'bi-bullseye',
        color: '#ef4444',
        unlocked: maxStreak >= 3,
        progress: Math.min(maxStreak / 3, 1)
    });

    //  Multitasker — 3+ simultaneously active registrations
    const activeRegs = ownWithEvents.filter(r =>
        ['accepted', 'pending'].includes(r.status) &&
        r.event?.startDate &&
        new Date(r.event.startDate) > new Date()
    );
    badges.push({
        id: 'multitasker',
        name: 'Multitasker',
        description: activeRegs.length >= 3
            ? `${activeRegs.length} aktive Registrierungen`
            : `${activeRegs.length}/3 aktive Registrierungen`,
        icon: 'bi-stack',
        color: '#8b5cf6',
        unlocked: activeRegs.length >= 3,
        progress: Math.min(activeRegs.length / 3, 1)
    });

    // Badges of switched-on plugins (SDK 1.1), after the built-in ones; 2 s per plugin at most
    badges.push(...await pluginBadgesFor(userId));

    return { participations, eventsById, stats, badges };
}

module.exports = { profileSummary };
