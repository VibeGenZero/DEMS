/** A private interaction bridge for the official support plugin. No caller-supplied channel or payload. */
const { PluginHttpError } = require('./errors');
const discordId = value => typeof value === 'string' && /^\d{17,20}$/.test(value);
const recordId = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);

/**
 * @param {object} options -> Registration, activation and permission checks bound to this plugin.
 * @returns {object} -> Private interaction registration, current role check and content-free notice.
 */
function createSupportApi({ id, official, requirePermission, requireOpen, host, readSettings }) {
    function guard(registering = false) {
        requirePermission('discord:support');
        if (!official || id !== 'support-tickets' || (!registering && !host.active?.())) {
            throw new PluginHttpError(403, 'Der private Support ist nicht verfügbar.');
        }
    }
    return Object.freeze({
        register(handler) {
            requireOpen();
            guard(true);
            if (typeof handler !== 'function') throw new PluginHttpError(400, 'Ungültige Supportfunktion.');
            host.setSupport(handler);
        },
        async access(userId) {
            guard();
            if (!discordId(userId)) throw new PluginHttpError(403, 'Mitglied nicht gefunden.');
            const current = await require('../bot').fetchMemberRoleIds(userId);
            const { teamRole } = await readSettings();
            guard();
            const team = current?.isMember === true && discordId(teamRole) && teamRole !== process.env.DISCORD_GUILD_ID
                && current.roleIds.includes(teamRole);
            return { member: current?.isMember ?? null, team };
        },
        async signal(ticketId, messageId) {
            guard();
            if (!recordId(ticketId) || !recordId(messageId)) return null;
            const { teamRole, teamChannel } = await readSettings();
            guard();
            if (!discordId(teamChannel) || !discordId(teamRole) || teamRole === process.env.DISCORD_GUILD_ID ||
                !host.limiter.take(id, 'post')) return null;
            return require('../bot').sendSupportSignal({ ticketId, messageId, teamRole, teamChannel });
        }
    });
}

module.exports = { createSupportApi };
