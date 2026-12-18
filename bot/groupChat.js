const { GatewayIntentBits } = require('discord.js');
const { state } = require('./client');
const { beginMemberQuestion, endMemberQuestion } = require('../ai/limits');
const { getAiClient } = require('../ai/client');
const { isFeatureOn } = require('../ai/settings');
const { recordUsage } = require('../ai/usage');

// Only reconciled private channels with an active AI notice can reach the provider.
const channels = new Map();
function track(channelId, plugin, id) {
    if (channelId) channels.set(channelId, { plugin, id });
}
async function onMessage(message) {
    if (!state.isReady || message.guildId !== process.env.DISCORD_GUILD_ID || message.author?.bot || !message.content)
        return;
    const entry = channels.get(message.channelId);
    if (!entry || !isFeatureOn('memberDiscord')) return;
    try {
        const provider = require('../plugin-sdk')
            .pluginHost()
            .groupProviders()
            .find((p) => p.id === entry.plugin);
        if (!provider) return;
        const settings = await provider.settings();
        const full =
            process.env.DISCORD_GROUP_CHAT_CONTENT === 'true' &&
            state.client.options.intents.has(GatewayIntentBits.MessageContent);
        const mentioned = message.mentions.users.has(state.client.user.id);
        if (!settings.funAi || !settings.rooms || (!mentioned && !(full && Math.random() * 100 < settings.chance)))
            return;
        const group = (await provider.provide()).find((g) => g.id === entry.id);
        const userId = message.author.id;
        if (!group?.ai || !group.rooms || !group.members.includes(userId)) return;
        const limit = Math.max(1, Math.min(50, Math.trunc(settings.history || 1)));
        const prior =
            full && limit > 1
                ? [...(await message.channel.messages.fetch({ limit: limit - 1, before: message.id })).values()]
                      .reverse()
                      .filter((m) => !m.system && m.content && group.members.includes(m.author.id))
                : [];
        const messages = [...prior, message].map((m) => ({ role: 'user', text: m.content.slice(0, 1000) }));
        const ticket = await beginMemberQuestion(userId);
        if (!ticket.ok) {
            if (mentioned)
                await message.reply({
                    content: 'Das KI-Limit ist erreicht oder eine Antwort läuft noch.',
                    allowedMentions: { parse: [], repliedUser: false }
                });
            return;
        }
        let result;
        try {
            await message.channel.sendTyping();
            result = await getAiClient().chat({
                system:
                    settings.prompt || 'Du bist ein freundlicher, humorvoller Mitspieler. Antworte kurz auf Deutsch.',
                messages,
                maxTokens: 400,
                timeoutMs: 20000
            });
            if (result.text?.trim() && channels.get(message.channelId)?.id === entry.id) {
                await message.reply({
                    content: result.text.slice(0, 2000),
                    allowedMentions: { parse: [], repliedUser: false }
                });
            }
        } finally {
            endMemberQuestion(userId);
            await recordUsage({ kind: 'member', usage: result?.usage, failed: !result });
        }
    } catch {
        console.warn('Fun-KI konnte nicht antworten.');
    }
}
module.exports = { channels, track, onMessage };
