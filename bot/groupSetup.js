const { ChannelType, OverwriteType } = require('discord.js');
const { db, doc, getDoc, setDoc, deleteDoc } = require('../firebaseAdmin');
const { state } = require('./client');
const { missingSetupRights } = require('../utils/discordPermissions');

// Persist Discord create results separately from editable plugin settings.
// Reset may only delete channels that this integration created in this guild.
const pending = new Set();

async function configure(guild, provider, patch, reset = false) {
    if (pending.has(provider.id)) throw Object.assign(new Error('Die Kanaleinrichtung läuft bereits.'), { status: 409 });
    pending.add(provider.id);
    try {
        return await configureChannels(guild, provider, patch, reset);
    } finally {
        pending.delete(provider.id);
    }
}

async function configureChannels(guild, provider, patch, reset) {
    if (!state.isReady || guild.id !== process.env.DISCORD_GUILD_ID) return null;
    const ref = doc(db, 'discordGroupSetup', guild.id + '_' + provider.id);
    const saved = (await getDoc(ref)).data() || {};
    const settings = { ...(await provider.settings()), ...patch };
    if (reset) {
        for (const key of ['board', 'panel', 'category']) {
            const channel = guild.channels.cache.get(saved[key]);
            if (!channel || (key === 'category' && channel.children.cache.size)) continue;
            try {
                await channel.delete('Spielersuche zurückgesetzt');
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
            deny: ['SendMessages']
        },
        {
            id: guild.members.me.id,
            type: OverwriteType.Member,
            allow: ['ViewChannel', 'ReadMessageHistory', 'SendMessages', 'EmbedLinks']
        }
    ];
    const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
    if (settings.board && settings.board === settings.panel)
        fail('Wähle für Spielersuchen und die Schnellsuche zwei verschiedene Kanäle.');
    const cache = guild.channels.cache;
    for (const key of ['category', 'board', 'panel']) {
        const channel = cache.get(settings[key]);
        if (!channel) continue;
        const valid = key === 'category' ? channel.type === ChannelType.GuildCategory
            : [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type);
        if (!valid) fail('Prüfe die ausgewählte Kategorie und die beiden Textkanäle.');
    }
    async function ensure(key, options) {
        if (!guild.channels.cache.has(saved[key])) {
            const missing = missingSetupRights(guild.members.me.permissions);
            if (missing) throw Object.assign(new Error(
                'Für die Einrichtung fehlen dem Bot folgende Rechte: ' + missing +
                '. Öffne System → Übersicht → Discord-Rechte in DEMS und folge der Anleitung.'
            ), { status: 403 });
            // Child channels inherit the category ACL, including private categories.
            const channel = await guild.channels.create(key === 'category' ? { ...options, permissionOverwrites } : options);
            saved[key] = channel.id;
            await setDoc(ref, saved);
        }
        return saved[key];
    }
    const needsParent = settings.autoChannels || !cache.has(settings.board) || !cache.has(settings.panel);
    if (needsParent && !cache.has(settings.category)) {
        patch.category = await ensure('category', { name: 'Spielersuche', type: ChannelType.GuildCategory });
    }
    const parent = patch.category || settings.category;
    for (const [key, name] of [
        ['board', 'spielersuchen'],
        ['panel', 'interface']
    ]) {
        if (settings[key] && guild.channels.cache.has(settings[key])) continue;
        const other = key === 'board' ? 'panel' : 'board';
        if (saved[key] && saved[key] === settings[other]) fail('Wähle für die beiden Funktionen unterschiedliche Kanäle.');
        patch[key] = await ensure(key, { name, type: ChannelType.GuildText, parent });
    }
    if (settings.rooms === undefined && !settings.autoChannels) patch.rooms = true;
    return patch;
}

async function setupGroupChannels(settings) {
    const unavailable = { error: 'Der Bot ist noch nicht mit dem Discord-Server verbunden. Prüfe die Verbindung unter System → Übersicht.' };
    if (!state.isReady) return unavailable;
    try {
        const guild = state.client.guilds.cache.get(process.env.DISCORD_GUILD_ID);
        if (!guild?.members.me) return unavailable;
        const provider = { id: 'spielesuche', settings: async () => settings };
        const values = await configure(guild, provider, {});
        return values ? { values } : unavailable;
    } catch (error) {
        if ([400, 403, 409].includes(error.status) && !error.code) return { error: error.message };
        return { error: 'Discord konnte die Kanäle nicht einrichten. Prüfe unter System → Übersicht die Discord-Rechte und die Berechtigungen der Kategorie. Speichere dann erneut.' };
    }
}

module.exports = { configure, setupGroupChannels };
