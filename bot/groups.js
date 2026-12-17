const { ChannelType, OverwriteType } = require('discord.js');
const { client, state } = require('./client');
const { db, doc, collection, getDocs, setDoc, deleteDoc } = require('../firebaseAdmin');

function providers() {
    return require('../plugin-sdk').pluginHost().groupProviders();
}
const interactions = require('./groupInteractions');
const chat = require('./groupChat');
function commands() {
    return providers().flatMap((p) => p.commands);
}
function handleGroup(interaction) {
    return interactions.handle(interaction, providers, syncGroups);
}

async function ignoreMissing(fn) {
    try {
        await fn();
    } catch (error) {
        if (![10003, 10008].includes(error.code)) throw error;
    }
}

// Resource IDs come only from Discord create/send responses, never from plugin data.
async function reconcile(guild, key, saved, group, save) {
    const fetch = (id) => guild.channels.fetch(id);
    if (saved.textId) chat.channels.delete(saved.textId);
    let voiceOccupied = false;
    for (const [field, type] of [
        ['textId', ChannelType.GuildText],
        ['voiceId', ChannelType.GuildVoice]
    ]) {
        if (!group?.rooms || (field === 'voiceId' && group.voice === false)) {
            if (
                !group &&
                field === 'voiceId' &&
                saved[field] &&
                guild.channels.cache.get(saved[field])?.members?.size
            ) {
                voiceOccupied = true;
                continue;
            }
            if (saved[field]) {
                await ignoreMissing(() => guild.channels.delete(saved[field]));
                delete saved[field];
                await save(saved);
            }
            continue;
        }
        const permissionOverwrites = [
            { id: guild.id, type: OverwriteType.Role, deny: ['ViewChannel'] },
            ...[guild.members.me.id, ...group.members].map((id) => ({
                id,
                type: OverwriteType.Member,
                allow: ['ViewChannel', 'Connect', 'SendMessages', 'ReadMessageHistory']
            }))
        ];
        if (saved[field] && !guild.channels.cache.has(saved[field])) delete saved[field];
        if (!saved[field]) {
            if (field === 'textId') delete saved.controlId;
            const room = await guild.channels.create({ name: 'runde-' + key.slice(-6), type, permissionOverwrites });
            saved[field] = room.id;
            await save(saved);
        } else if (saved.members !== group.members.join()) {
            await (await fetch(saved[field])).permissionOverwrites.set(permissionOverwrites);
        }
    }
    if (group && saved.members !== group.members.join()) {
        saved.members = group.members.join();
        await save(saved);
    }
    if (saved.message && saved.channel !== group?.channel) {
        await ignoreMissing(async () => (await fetch(saved.channel)).messages.delete(saved.message));
        delete saved.message;
        await save(saved);
    }
    if (voiceOccupied) return false;
    if (group?.host && saved.textId) {
        const room = await fetch(saved.textId);
        const panel = interactions.controls(group, saved.voiceId ? await fetch(saved.voiceId) : null);
        const signature = JSON.stringify(panel);
        if (!saved.controlId || saved.controls !== signature) {
            if (saved.controlId) {
                try {
                    await room.messages.edit(saved.controlId, panel);
                } catch (error) {
                    if (error.code !== 10008) throw error;
                    delete saved.controlId;
                }
            }
            if (!saved.controlId) saved.controlId = (await room.send(panel)).id;
            saved.controls = signature;
            await save(saved);
        }
        if (group.ai) chat.track(saved.textId, group.plugin, group.id);
    }
    if (!group?.channel) return true;
    const payload = interactions.announcement(group);
    const signature = JSON.stringify(payload);
    const board = await fetch(group.channel);
    const pin = async () => {
        if (!!group.spotlight === !!saved.pinned) return;
        if (group.spotlight) await board.messages.pin(saved.message);
        else await board.messages.unpin(saved.message);
        saved.pinned = !!group.spotlight;
        await save(saved);
    };
    if (saved.message && saved.signature === signature) {
        await pin();
        return true;
    }
    if (saved.message) {
        try {
            await board.messages.edit(saved.message, payload);
        } catch (error) {
            if (error.code !== 10008) throw error;
            delete saved.message;
        }
    }
    if (!saved.message) {
        if (
            !saved.announced &&
            group.pingRole &&
            (await require('./pluginRoles').listPluginRoles()).some((r) => r.id === group.pingRole)
        ) {
            payload.content = '<@&' + group.pingRole + '>';
            payload.allowedMentions.roles = [group.pingRole];
        }
        saved.message = (await board.send(payload)).id;
        saved.announced = true;
        saved.pinned = false;
    }
    Object.assign(saved, { channel: group.channel, signature });
    await save(saved);
    await pin();
    return true;
}

let busy = false;
let lastCommands;
async function syncGroups(refresh) {
    if (!state.isReady || busy) return false;
    busy = true;
    try {
        const enabled = providers();
        const signature = enabled.map((p) => p.id).join();
        if (lastCommands !== undefined && lastCommands !== signature)
            await require('./commands').registerSlashCommands();
        lastCommands = signature;
        const wanted = new Map();
        for (const p of enabled) {
            for (const group of await p.provide()) wanted.set(p.id + '_' + group.id, { ...group, plugin: p.id });
        }
        const store = collection(db, 'discordGroups');
        const old = new Map((await getDocs(store)).docs.map((d) => [d.id, d.data()]));
        const guild = client.guilds.cache.get(process.env.DISCORD_GUILD_ID);
        if (!guild) return false;
        for (const key of new Set([...old.keys(), ...wanted.keys()])) {
            try {
                const ref = doc(store, key);
                const previous = old.get(key) || {};
                if (refresh && key === refresh + '_panel') delete previous.signature;
                const done = await reconcile(guild, key, previous, wanted.get(key), (value) => setDoc(ref, value));
                if (done && !wanted.has(key)) await deleteDoc(ref);
            } catch (error) {
                console.warn('Discord-Gruppensuche:', error.message);
            }
        }
        return true;
    } catch (error) {
        console.warn('Gruppenabgleich fehlgeschlagen:', error.message);
        return false;
    } finally {
        busy = false;
    }
}

module.exports = { commands, handleGroup, syncGroups, reconcile };
