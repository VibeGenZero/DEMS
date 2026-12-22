/** One explicit text channel. Edits never fall back to a second post. */
const { state } = require('./client');
const { ChannelType, PermissionsBitField } = require('discord.js');
const { ViewChannel, SendMessages, ReadMessageHistory } = PermissionsBitField.Flags;

/**
 * Publish or edit the bot's own public text message after a fresh permission check.
 * @param {object} target -> Selected channel, optional known message and rendered content.
 * @returns {Promise<object>} -> Receipt, definite failure or an uncertain first send.
 */
async function publishChannelText({ channelId, messageId, content }) {
    if (!state.isReady) return { ok: false };
    let sending = false;
    try {
        const channel = await state.client.channels.fetch(channelId, { force: true });
        if (!channel || channel.guildId !== process.env.DISCORD_GUILD_ID ||
            ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) ||
            !channel.permissionsFor(channel.guild.roles.everyone)?.has(ViewChannel) ||
            !channel.permissionsFor(channel.guild.members.me)?.has([ViewChannel, SendMessages, ReadMessageHistory])) return { ok: false };
        const payload = { content, allowedMentions: { parse: [] } };
        if (messageId) {
            const previous = await channel.messages.fetch(messageId);
            if (previous.author.id !== state.client.user.id) return { ok: false };
            await previous.edit(payload);
            return { ok: true, messageId };
        }
        sending = true;
        const message = await channel.send(payload);
        return { ok: true, messageId: message.id };
    } catch (error) {
        console.error('Discord-Veröffentlichung fehlgeschlagen', error.code || error.name);
        return { ok: false, uncertain: sending && ![50001, 50013, 10003].includes(error.code) };
    }
}

module.exports = { publishChannelText };
