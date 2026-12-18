const { ChannelType, OverwriteType } = require('discord.js');
const { state } = require('./client');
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
async function reconcile(guild, key, saved, group, save, trace = () => {}) {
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
                trace('Privaten Raum löschen', saved[field], 'Kanäle verwalten');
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
            trace('Privaten Raum erstellen', null, 'Kanäle verwalten, Kanal ansehen, Nachrichten senden, Nachrichtenverlauf anzeigen und Verbinden');
            const room = await guild.channels.create({ name: 'runde-' + key.slice(-6), type, ...(group.category ? { parent: group.category } : {}), permissionOverwrites });
            saved[field] = room.id;
            await save(saved);
        } else if (saved.members !== group.members.join()) {
            trace('Teilnehmerrechte ändern', saved[field], 'Berechtigungen verwalten (Rollen verwalten)');
            await (await fetch(saved[field])).permissionOverwrites.set(permissionOverwrites);
        }
    }
    if (group && saved.members !== group.members.join()) {
        saved.members = group.members.join();
        await save(saved);
    }
    if (saved.message && saved.channel !== group?.channel) {
        if (!group && saved.roundEnd && saved.signature) {
            const board = await fetch(saved.channel).catch(error => {
                if (error.code !== 10003) throw error;
            });
            // Close the public controls even if a separate unpin permission is missing.
            if (board && !saved.closed) {
                trace('Spielesuche abschließen', saved.channel, 'Kanal ansehen, Nachrichten senden und Links einbetten');
                await ignoreMissing(() => board.messages.edit(saved.message, interactions.endedAnnouncement(saved)));
                saved.closed = true;
                await save(saved);
            }
            if (board && saved.pinned) {
                trace('Spotlight entfernen', saved.channel, 'Nachrichten anheften');
                await ignoreMissing(() => board.messages.unpin(saved.message));
            }
        } else {
            trace('Alten Beitrag entfernen', saved.channel, 'Kanal ansehen und Nachrichtenverlauf anzeigen');
            await ignoreMissing(async () => (await fetch(saved.channel)).messages.delete(saved.message));
        }
        delete saved.roundEnd;
        delete saved.message;
        await save(saved);
    }
    if (voiceOccupied) return false;
    if (group?.host && saved.textId) {
        trace('Raumsteuerung veröffentlichen', saved.textId, 'Kanal ansehen und Nachrichten senden');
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
    trace('Spielesuche veröffentlichen', group.channel, 'Kanal ansehen, Nachrichten senden und Links einbetten');
    const board = await fetch(group.channel);
    const pin = async () => {
        if (!!group.spotlight === !!saved.pinned) return;
        trace('Spotlight ändern', group.channel, 'Nachrichten anheften');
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
    if (group.game && group.end) saved.roundEnd = group.end;
    Object.assign(saved, { channel: group.channel, signature });
    await save(saved);
    await pin();
    return true;
}

let busy = false;
let lastCommands;
// Keep only the last failed operation per resource, until the next successful reconciliation.
const denied = new Map();
function permissionFailures(guildId) {
    const unique = new Map();
    for (const entry of denied.values()) {
        if (entry.guildId === guildId) unique.set(entry.message, entry.check);
    }
    return [...unique.values()];
}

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
        const guild = state.client.guilds.cache.get(process.env.DISCORD_GUILD_ID);
        if (!guild) return false;
        const keys = new Set([...old.keys(), ...wanted.keys()]);
        for (const key of denied.keys()) if (!keys.has(key)) denied.delete(key);
        for (const key of keys) {
            let operation;
            const trace = (action, channelId, rights) => { operation = { action, channelId, rights }; };
            try {
                const ref = doc(store, key);
                const previous = old.get(key) || {};
                // Disabling or resetting a provider removes its posts without archiving them.
                if (previous.roundEnd && !enabled.some(p => key.startsWith(p.id + '_'))) delete previous.roundEnd;
                if (refresh && key === refresh + '_panel') delete previous.signature;
                const done = await reconcile(guild, key, previous, wanted.get(key), (value) => setDoc(ref, value), trace);
                if (done && !wanted.has(key)) await deleteDoc(ref);
                denied.delete(key);
            } catch (error) {
                if (operation && ([50001, 50013].includes(error.code) || error.status === 403)) {
                    const { action, channelId, rights } = operation;
                    const target = channelId ? '#' + (guild.channels.cache.get(channelId)?.name || channelId) : 'Server';
                    const plugin = wanted.get(key)?.plugin || key.split('_')[0];
                    const title = 'Letzter Gruppenabgleich · ' + action + ' · ' + target;
                    const detail = 'Discord hat den Zugriff verweigert. Prüfe: ' + rights + '.';
                    const fix = [channelId ? 'Öffne in Discord den Kanal → Kanal bearbeiten → Berechtigungen und prüfe die Bot-Rolle.'
                        : 'Öffne in Discord die Servereinstellungen → Rollen → Bot-Rolle → Berechtigungen.',
                    'Erlaube die genannten Rechte und speichere. Der Bot versucht es beim nächsten Abgleich automatisch erneut.'];
                    const message = plugin + ' · ' + title + ' · ' + detail;
                    if (denied.get(key)?.message !== message)
                        console.warn('Discord-Gruppensuche:', message, 'Hilfe unter System → Übersicht → Discord-Rechte.');
                    denied.set(key, { guildId: guild.id, message, check: { plugin, title, detail, fix, level: 'error' } });
                    continue;
                }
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

module.exports = { commands, handleGroup, syncGroups, reconcile, permissionFailures };
