/**
 * Discussion thread of an event announcement (B-14): one public thread per
 * event, opened on the announcement message.
 */
const { ThreadAutoArchiveDuration } = require('discord.js');
const { state } = require('./client');
const { isGoneDiscordError } = require('./messages');

// Discord's limit for a thread name
const THREAD_NAME_MAX_LENGTH = 100;

/**
 * Whether a stored thread still exists in Discord.
 *
 * @param {Object} existing -> `{ guildId, threadId }`.
 * @returns {Promise<boolean>} -> False only when Discord says it is gone; true on other errors,
 *   so a hiccup never opens a second thread.
 */
async function threadStillExists(existing) {
    try {
        return !!(await state.client.channels.fetch(existing.threadId));
    } catch (err) {
        if (isGoneDiscordError(err)) return false;
        console.error('Could not check the discussion thread:', err.message);
        return true;
    }
}

/**
 * The discussion thread of an event: the stored one while it exists, else a
 * new public thread on the given announcement message.
 *
 * @param {{ channelId: string, messageId: string }} sent -> The announcement just posted.
 * @param {string} title -> Event title, the thread name.
 * @param {Object|null} [existing] -> `event.discordThread`.
 * @returns {Promise<Object|null>} -> `{ guildId, threadId }`; `existing` when kept; null when the bot
 *   is not ready or Discord refused the thread.
 * @example
 * const thread = await ensureAnnouncementThread(sent, event.title, event.discordThread);
 */
async function ensureAnnouncementThread(sent, title, existing = null) {
    if (!state.isReady) return null;
    try {
        if (existing && existing.threadId && await threadStillExists(existing)) return existing;

        const channel = await state.client.channels.fetch(sent.channelId);
        const message = await channel.messages.fetch(sent.messageId);
        const thread = await message.startThread({
            name: String(title || 'Diskussion').slice(0, THREAD_NAME_MAX_LENGTH),
            autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek
        });
        console.log(`🧵 Discussion thread opened for "${title}"`);
        return { guildId: thread.guildId || channel.guildId || null, threadId: thread.id };
    } catch (err) {
        console.error('Could not open the discussion thread:', err.message);
        return null;
    }
}

// Discord's "Missing Permissions": locking needs Manage Threads, archiving the own thread does not
const MISSING_PERMISSIONS = 50013;
const CLOSE_REASON = 'Event beendet';

/**
 * Close the discussion thread of an event that is over (#169): locked and archived,
 * so members can no longer write in it; the history stays readable.
 *
 * @param {Object|null} thread -> `event.discordThread` (`{ guildId, threadId }`).
 * @returns {Promise<'closed'|'archived'|'gone'|false>} -> 'closed' (locked + archived), 'archived'
 *   (the bot lacks Manage Threads, so only archived), 'gone' (deleted in Discord), false when
 *   the bot is not ready or Discord failed otherwise (the next scheduler pass tries again).
 * @example
 * const result = await closeEventThread(event.discordThread);
 */
async function closeEventThread(thread) {
    if (!state.isReady || !thread || !thread.threadId) return false;
    try {
        const channel = await state.client.channels.fetch(thread.threadId);
        if (!channel) return 'gone';
        // Discord refuses to change an archived thread unless the change unarchives it
        if (channel.archived) await channel.edit({ archived: false, reason: CLOSE_REASON });
        try {
            await channel.edit({ locked: true, archived: true, reason: CLOSE_REASON });
            return 'closed';
        } catch (err) {
            if (err.code !== MISSING_PERMISSIONS) throw err;
            console.warn('⚠️ Diskussions-Thread: Dem Bot fehlt das Recht „Threads verwalten“, der Thread wird nur archiviert.');
            await channel.edit({ archived: true, reason: CLOSE_REASON });
            return 'archived';
        }
    } catch (err) {
        if (isGoneDiscordError(err)) return 'gone';
        console.error('Could not close the discussion thread:', err.message);
        return false;
    }
}

/**
 * Open the discussion thread again after its event was moved into the future (#169).
 *
 * @param {Object|null} thread -> `event.discordThread`.
 * @returns {Promise<true|'gone'|false>} -> true when unlocked and unarchived, 'gone' when deleted,
 *   false when the bot is not ready or Discord refused (logged).
 */
async function reopenEventThread(thread) {
    if (!state.isReady || !thread || !thread.threadId) return false;
    try {
        const channel = await state.client.channels.fetch(thread.threadId);
        if (!channel) return 'gone';
        await channel.edit({ archived: false, locked: false, reason: 'Event verlängert' });
        return true;
    } catch (err) {
        if (isGoneDiscordError(err)) return 'gone';
        console.error('Could not reopen the discussion thread:', err.message);
        return false;
    }
}

module.exports = { ensureAnnouncementThread, closeEventThread, reopenEventThread };
