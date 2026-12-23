// Explicit, one-off test against a designated Discord guild. No gateway, application database or bot scheduler.
const { Client, ChannelType, MessageFlags, Routes } = require('discord.js');
const { randomUUID } = require('node:crypto');
const { groupMessage } = require('../plugin-sdk/discord');
const { version } = require('../package.json');

class CheckError extends Error {}

async function checkDiscord(client, env) {
    const token = env.DISCORD_TEST_BOT_TOKEN?.trim();
    const guildId = env.DISCORD_TEST_GUILD_ID?.trim();
    const channelId = env.DISCORD_TEST_CHANNEL_ID?.trim();
    const snowflake = /^\d{17,20}$/;
    if (!token || !snowflake.test(guildId || '') || !snowflake.test(channelId || '')) {
        throw new CheckError('Bitte DISCORD_TEST_BOT_TOKEN, DISCORD_TEST_GUILD_ID und DISCORD_TEST_CHANNEL_ID für einen Testbot setzen.');
    }

    client.rest.setToken(token);
    const bot = await client.rest.get(Routes.user());
    if (!bot.bot) throw new CheckError('Der Test benötigt einen Bot.');
    const channel = await client.channels.fetch(channelId, { force: true, allowUnknownGuild: true });
    if (channel?.type !== ChannelType.GuildText || channel.guildId !== guildId || channel.id !== channelId) {
        throw new CheckError('Bitte einen Textkanal auf dem konfigurierten Testserver wählen.');
    }
    const id = randomUUID();
    const text = 'DEMS ' + version + ' · Testnachricht für den Discord-Versand · ' + id.slice(0, 8);
    const sent = await channel.send({
        ...groupMessage('spielesuche', text, null, { id }),
        nonce: id.replaceAll('-', '').slice(0, 24), enforceNonce: true
    });
    // Bypass the client's message cache. A successful POST alone does not prove read-back.
    const saved = await client.rest.get(Routes.channelMessage(channelId, sent.id));
    if (saved.id !== sent.id || saved.channel_id !== channelId || saved.author?.id !== bot.id
        || !(saved.flags & MessageFlags.IsComponentsV2) || saved.components?.[0]?.components?.[0]?.content !== text) {
        throw new CheckError('Die gelesene Nachricht stimmt nicht mit der Testnachricht überein.');
    }
    return 'https://discord.com/channels/' + guildId + '/' + channelId + '/' + sent.id;
}

if (require.main === module) {
    const client = new Client({ intents: [], rest: { retries: 0, timeout: 10000 } });
    checkDiscord(client, process.env).then(url => {
        console.log('Testnachricht gesendet und von Discord zurückgelesen.', url);
    }).catch(error => {
        // Never print a request, credentials or message contents on failure.
        const status = Number.isInteger(error?.status) ? ' (HTTP ' + error.status + ')' : '';
        console.error(error instanceof CheckError ? error.message : 'Discord-Test fehlgeschlagen' + status + '. Prüfe Token und Kanalrechte.');
        process.exitCode = 1;
    }).finally(() => client.destroy());
}

module.exports = { checkDiscord };
