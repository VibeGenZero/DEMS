const { ChannelType, OverwriteType } = require('discord.js');
const { db, doc, getDoc, setDoc, deleteDoc } = require('../firebaseAdmin');
const { state } = require('./client');

// Persist Discord create results separately from editable plugin settings.
// Reset may only delete channels that this integration created in this guild.
async function configure(guild, provider, patch, reset = false) {
    if (!state.isReady || guild.id !== process.env.DISCORD_GUILD_ID) return null;
    const ref = doc(db, 'discordGroupSetup', guild.id + '_' + provider.id);
    const saved = (await getDoc(ref)).data() || {};
    const settings = { ...(await provider.settings()), ...patch };
    if (reset) {
        for (const key of ['board', 'panel', 'category']) {
            const channel = guild.channels.cache.get(saved[key]);
            if (!channel || (key === 'category' && channel.children.cache.size)) continue;
            try {
                await channel.delete('Spielesuche zurückgesetzt');
            } catch (err) {
                if (err.code !== 10003) throw err;
            }
        }
        await deleteDoc(ref);
        return Object.fromEntries(Object.keys(settings).map((k) => [k, null]));
    }
    const permissionOverwrites = [
        {
            id: guild.id,
            type: OverwriteType.Role,
            allow: ['ViewChannel', 'ReadMessageHistory'],
            deny: ['SendMessages']
        },
        {
            id: guild.members.me.id,
            type: OverwriteType.Member,
            allow: ['ViewChannel', 'ReadMessageHistory', 'SendMessages']
        }
    ];
    async function ensure(key, options) {
        if (!guild.channels.cache.has(saved[key])) {
            const channel = await guild.channels.create({ ...options, permissionOverwrites });
            saved[key] = channel.id;
            await setDoc(ref, saved);
        }
        return saved[key];
    }
    for (const [key, name] of [
        ['board', 'spielersuchen'],
        ['panel', 'interface']
    ]) {
        if (settings[key] && guild.channels.cache.has(settings[key])) continue;
        const parent = await ensure('category', { name: 'Spielesuche', type: ChannelType.GuildCategory });
        patch[key] = await ensure(key, { name, type: ChannelType.GuildText, parent });
    }
    if (settings.rooms === undefined) patch.rooms = true;
    return patch;
}

module.exports = { configure };
