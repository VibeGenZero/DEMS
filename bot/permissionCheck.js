const { ChannelType } = require('discord.js');
const { state } = require('./client');
const { isPluginAssignableRole, toGuardRole } = require('./pluginRoles');
const { permissionReport, unavailable } = require('../utils/discordPermissions');

// Read fresh role and overwrite data. Concurrent requests share only the in-flight fetch.
let pending;
async function fetchAccess(guild) {
    const [roles, channels, me] = await Promise.all([
        guild.roles.fetch(), guild.channels.fetch(), guild.members.fetchMe({ force: true })
    ]);
    const options = {
        everyoneId: guild.id, botTopPosition: me.roles.highest.position,
        adminRoleId: process.env.DISCORD_ADMIN_ROLE_ID || ''
    };
    return {
        has: key => me.permissions.has(key),
        channel(id) {
            const channel = channels.get(id);
            if (!channel) return null;
            const permissions = channel.permissionsFor(me);
            const text = [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type);
            const type = text ? 'text' : channel.type === ChannelType.GuildCategory ? 'category' : 'other';
            return { type, name: channel.name, has: key => !!permissions?.has(key) };
        },
        role(id) {
            const role = roles.get(id);
            return role && {
                mentionable: role.mentionable,
                assignable: isPluginAssignableRole(toGuardRole(guild, role), options)
            };
        }
    };
}

async function checkDiscordPermissions(config) {
    if (!state.isReady) return unavailable(false);
    try {
        const guild = state.client.guilds.cache.get(process.env.DISCORD_GUILD_ID);
        if (!guild) return unavailable(true);
        if (pending?.guild !== guild) {
            const task = fetchAccess(guild).finally(() => {
                if (pending?.task === task) pending = null;
            });
            pending = { guild, task };
        }
        const access = await pending.task;
        const report = permissionReport(access, config);
        if (config.plugins) report.checks.push(...require('./groups').permissionFailures(guild.id));
        return report;
    } catch (error) {
        console.warn('Discord-Rechteprüfung fehlgeschlagen:', error.code || error.name);
        return unavailable(true);
    }
}

module.exports = { checkDiscordPermissions };
