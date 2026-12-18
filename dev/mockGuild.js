/**
 * The simulated Discord server of the dev mock mode.
 *
 * All IDs look like Discord snowflakes (18 digits), so code that works with
 * them - e.g. the avatar fallback `parseInt(id) % 5` - behaves like with real
 * data. The personas are the accounts offered on the dev login page, the
 * members fill participant lists and the guest search.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const GUILD = { id: '100000000000000000', name: 'DEMS Dev Server', memberCount: 42 };

const ROLE_ID = {
    ADMIN: '110000000000000001',
    MODERATOR: '110000000000000002',
    MEMBER: '110000000000000003',
    RAID_TEAM: '110000000000000004',
    VIP: '110000000000000005',
    BOT: '110000000000000006',
    // Handed out to accepted participants of some seed events, taken back after them (B-10)
    EVENT: '110000000000000007'
};

// Highest position first, like getGuildRoles() returns them; `permissions` (discord.js flag names)
// feed the plugin role guard (bot/pluginRoles.js): the moderator role is refused for plugins
const ROLES = [
    { id: ROLE_ID.BOT, name: 'DEMS Bot', color: 0x5865f2, managed: true, position: 7, permissions: ['Administrator'] },
    { id: ROLE_ID.ADMIN, name: 'Admin', color: 0xef4444, managed: false, position: 6, permissions: ['Administrator'] },
    { id: ROLE_ID.MODERATOR, name: 'Moderator', color: 0xf59e0b, managed: false, position: 5, permissions: ['ManageMessages', 'KickMembers'] },
    { id: ROLE_ID.RAID_TEAM, name: 'Raid-Team', color: 0x22c55e, managed: false, position: 4, permissions: [] },
    { id: ROLE_ID.VIP, name: 'VIP', color: 0xa855f7, managed: false, position: 3, permissions: [] },
    { id: ROLE_ID.EVENT, name: 'Event-Teilnehmer', color: 0x14b8a6, managed: false, position: 2, permissions: [] },
    { id: ROLE_ID.MEMBER, name: 'Mitglied', color: 0x3b82f6, managed: false, position: 1, permissions: [] }
];

const CHANNEL_ID = {
    GENERAL: '120000000000000001',
    ANNOUNCEMENTS: '120000000000000002',
    EVENTS: '120000000000000003',
    LOBBY: '120000000000000004',
    EVENT_VOICE: '120000000000000005',
    STAGE: '120000000000000006',
    FORUM: '120000000000000007',
    MOD_INTERNAL: '120000000000000008',
    SPIELERSUCHEN: '120000000000000009',
    INTERFACE: '120000000000000010'
};

// `type` uses the simplified format of bot.js ('text' | 'voice');
// `isPublic` decides whether getPublicGuildChannels() offers the channel
const CHANNELS = [
    { id: CHANNEL_ID.GENERAL, name: 'allgemein', type: 'text', isPublic: true },
    { id: CHANNEL_ID.ANNOUNCEMENTS, name: 'ankündigungen', type: 'text', isPublic: true },
    { id: CHANNEL_ID.EVENTS, name: 'events', type: 'text', isPublic: true },
    { id: CHANNEL_ID.LOBBY, name: 'Lobby', type: 'voice', isPublic: true },
    { id: CHANNEL_ID.EVENT_VOICE, name: 'Event-Voice', type: 'voice', isPublic: true },
    { id: CHANNEL_ID.STAGE, name: 'Bühne', type: 'voice', isPublic: true },
    { id: CHANNEL_ID.FORUM, name: 'forum', type: 'text', isPublic: true },
    { id: CHANNEL_ID.SPIELERSUCHEN, name: 'spielersuchen', type: 'text', isPublic: true },
    { id: CHANNEL_ID.INTERFACE, name: 'interface', type: 'text', isPublic: true },
    { id: CHANNEL_ID.MOD_INTERNAL, name: 'mod-intern', type: 'text', isPublic: false }
];

// Categories for auto-created event channels (setup wizard, #138)
const CATEGORY_ID = { EVENTS: '120000000000000020', SPIELERSUCHE: '120000000000000021' };
const CATEGORIES = [{ id: CATEGORY_ID.EVENTS, name: 'Events' }, { id: CATEGORY_ID.SPIELERSUCHE, name: 'Spielersuche' }];

// Accounts offered on the dev login page
const PERSONAS = [
    {
        id: 'admin', userId: '200000000000000001', username: 'mori', displayName: 'Mori (Admin)',
        roles: [ROLE_ID.ADMIN, ROLE_ID.MEMBER], description: 'Admin-Bereich, Bot-Zentrale, Wartung', isNewcomer: false
    },
    {
        id: 'raider', userId: '200000000000000002', username: 'lena', displayName: 'Lena',
        roles: [ROLE_ID.MEMBER, ROLE_ID.RAID_TEAM], description: 'Mitglied mit Rolle Raid-Team', isNewcomer: false
    },
    {
        id: 'member', userId: '200000000000000003', username: 'tom', displayName: 'Tom',
        roles: [ROLE_ID.MEMBER], description: 'Mitglied ohne Sonderrollen', isNewcomer: false
    },
    {
        id: 'newbie', userId: '200000000000000004', username: 'neo', displayName: 'Neo (Neuling)',
        roles: [], description: 'Erster Login, noch kein Profil', isNewcomer: true
    }
];

// Further members of the mock server -> participants, commenters, guests
const MEMBERS = [
    { userId: '200000000000000011', username: 'kira', displayName: 'Kira', roles: [ROLE_ID.MEMBER, ROLE_ID.RAID_TEAM] },
    { userId: '200000000000000012', username: 'jonas', displayName: 'Jonas', roles: [ROLE_ID.MEMBER] },
    { userId: '200000000000000013', username: 'aylin', displayName: 'Aylin', roles: [ROLE_ID.MEMBER, ROLE_ID.VIP] },
    { userId: '200000000000000014', username: 'ben', displayName: 'Ben', roles: [ROLE_ID.MEMBER, ROLE_ID.RAID_TEAM] },
    { userId: '200000000000000015', username: 'chiara', displayName: 'Chiara', roles: [ROLE_ID.MEMBER, ROLE_ID.MODERATOR] },
    { userId: '200000000000000016', username: 'dennis', displayName: 'Dennis', roles: [ROLE_ID.MEMBER, ROLE_ID.RAID_TEAM] },
    { userId: '200000000000000017', username: 'elif', displayName: 'Elif', roles: [ROLE_ID.MEMBER] },
    { userId: '200000000000000018', username: 'felix', displayName: 'Felix', roles: [ROLE_ID.MEMBER, ROLE_ID.RAID_TEAM] },
    { userId: '200000000000000019', username: 'greta', displayName: 'Greta', roles: [ROLE_ID.MEMBER] }
];

// Generated accounts for load tests (docs/wiki/ops/load-testing.md): /auth/dev-login/load-<n>, n = 1..LOAD_USER_MAX.
// Not on the persona page and not in the member search; plain members with the Raid-Team role,
// so the role-only raid of the seed takes them too.
const LOAD_USER_MAX = 5000;
const LOAD_PERSONA_PATTERN = /^load-([1-9]\d{0,3})$/;
const LOAD_USER_ID_PATTERN = /^3(\d{17})$/;

/**
 * Load-test account number n as a persona.
 *
 * @param {number} n -> Account number.
 * @returns {Object|null} -> Persona-like account, null outside 1..LOAD_USER_MAX.
 */
function loadTestUser(n) {
    if (!Number.isInteger(n) || n < 1 || n > LOAD_USER_MAX) return null;
    return {
        id: `load-${n}`,
        userId: `3${String(n).padStart(17, '0')}`,
        username: `lasttest${n}`,
        displayName: `Lasttest ${n}`,
        roles: [ROLE_ID.MEMBER, ROLE_ID.RAID_TEAM],
        description: 'Generiertes Konto für Lasttests',
        isNewcomer: false
    };
}

/**
 * Load-test account behind a dev-login id like `load-17`.
 *
 * @param {string} personaId -> Id from the login path.
 * @returns {Object|null} -> Account, null for any other id.
 */
function findLoadTestPersona(personaId) {
    const match = LOAD_PERSONA_PATTERN.exec(String(personaId));
    return match ? loadTestUser(Number(match[1])) : null;
}

/**
 * Load-test account behind a Discord user id.
 *
 * @param {string} userId -> Discord user ID.
 * @returns {Object|null} -> Account, null for any other id.
 */
function findLoadTestMember(userId) {
    const match = LOAD_USER_ID_PATTERN.exec(String(userId));
    const account = match ? loadTestUser(Number(match[1])) : null;
    return account && account.userId === userId ? account : null;
}

/**
 * Find a persona or member of the mock server.
 *
 * @param {string} userId -> Discord user ID.
 * @returns {Object|null} -> Persona, member or load-test account, null when unknown.
 */
function findMember(userId) {
    return [...PERSONAS, ...MEMBERS].find(member => member.userId === userId) || findLoadTestMember(userId);
}

/**
 * Discord's default avatar for a user without an own avatar.
 *
 * @param {string} userId -> Numeric Discord user ID.
 * @returns {string} -> URL of the default avatar.
 */
function defaultAvatar(userId) {
    return `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(userId) % 5n)}.png`;
}

/**
 * Scheduled events offered by the Discord import of the admin area.
 *
 * @param {Date} now -> Reference time, the events lie in the future of it.
 * @returns {Array<Object>} -> Events in the format of getGuildScheduledEvents().
 */
function buildScheduledEvents(now) {
    const scheduled = (id, name, description, inDays, durationHours, location) => {
        const start = now.getTime() + inDays * DAY;
        return {
            id,
            name,
            description,
            scheduledStartTimestamp: start,
            scheduledEndTimestamp: start + durationHours * HOUR,
            image: null,
            location,
            url: `https://discord.com/events/${GUILD.id}/${id}`
        };
    };

    return [
        scheduled('130000000000000001', 'Community-Quiz', 'Quizabend mit Preisen für die besten drei Teams.', 4, 2, 'Discord'),
        scheduled('130000000000000002', 'Turnier-Qualifikation', 'Qualifikationsrunde für das Herbstturnier.', 12, 4, 'Event-Voice')
    ];
}

module.exports = {
    GUILD,
    ROLE_ID,
    ROLES,
    CHANNEL_ID,
    CHANNELS,
    CATEGORY_ID,
    CATEGORIES,
    PERSONAS,
    MEMBERS,
    LOAD_USER_MAX,
    findLoadTestPersona,
    findMember,
    defaultAvatar,
    buildScheduledEvents
};
