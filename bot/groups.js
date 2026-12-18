const { ChannelType, OverwriteType } = require('discord.js');
const { state } = require('./client');
const { db, doc, collection, getDoc, getDocs, setDoc, deleteDoc } = require('../firebaseAdmin');

function providers() {
    return require('../plugin-sdk').pluginHost().groupProviders();
}
const interactions = require('./groupInteractions');
const views = require('./groupViews');
const chat = require('./groupChat');
function commands() {
    return providers().flatMap((p) => p.commands);
}
function handleGroup(interaction) {
    return interactions.handle(interaction, providers, syncGroups, joinedRoom, postedLink);
}

// A join may overlap the periodic sync. Wait for that pass, then reconcile
// the new roster before disclosing the private channel to the joining user.
async function joinedRoom(plugin, id, userId) {
    if (!state.isReady) return null;
    if (inFlight) await inFlight;
    await syncGroups();
    const record = (await getDoc(doc(db, 'discordGroups', plugin + '_' + id))).data();
    if (!record?.textId || record.deleteTextAt || !record.members?.split(',').includes(userId)) return null;
    return record.textId;
}

// After publishing, wait for the post and link to it from the private answer.
async function postedLink(plugin, id) {
    if (!state.isReady) return null;
    if (inFlight) await inFlight;
    await syncGroups();
    const record = (await getDoc(doc(db, 'discordGroups', plugin + '_' + id))).data();
    if (!record?.message || !record.channel) return null;
    return 'https://discord.com/channels/' + process.env.DISCORD_GUILD_ID + '/' + record.channel + '/' + record.message;
}

async function ignoreMissing(fn) {
    try {
        await fn();
    } catch (error) {
        if (![10003, 10008].includes(error.code)) throw error;
    }
}

// Discord: unknown message (deleted meanwhile) and invalid form body (an
// embed message from before 1.5 that cannot become Components V2).
const GONE = 10008;
const NOT_V2 = 50035;

/**
 * Edit a bot message in place or send it again when it is gone or cannot be
 * converted; `content: null` and `embeds: []` turn an old message into V2.
 *
 * @returns {Promise<{ id: string }>} -> The id of the message that now shows the payload.
 */
async function editOrSend(channel, id, payload) {
    if (id) {
        try {
            await channel.messages.edit(id, { ...payload, content: null, embeds: [] });
            return { id };
        } catch (error) {
            if (error.code === NOT_V2) await ignoreMissing(() => channel.messages.delete(id));
            else if (error.code !== GONE) throw error;
        }
    }
    return { id: (await channel.send(payload)).id };
}

// Resource IDs come only from Discord create/send responses, never from plugin data.
async function reconcile(guild, key, saved, group, save, trace = () => {}) {
    // A missing permission in a private room must not leave the board stale.
    // Likewise failed board updates must not block chat and voice cleanup.
    let done, roomFailure, operation;
    try {
        done = await updateRooms(guild, key, saved, group, save, (...args) => { operation = args; });
    } catch (error) {
        roomFailure = error;
    }
    await updateBoard(guild, saved, group, save, trace);
    if (roomFailure) {
        if (operation) trace(...operation);
        throw roomFailure;
    }
    return done;
}

// Discord may queue renames. Coalesce roster changes without delaying
// permission edits, reminders or the public post behind a cosmetic update.
const renaming = new Set();
function refreshVoiceName(voice, name) {
    if (!state.isReady || voice.name === name || !voice.setName || renaming.has(voice.id)) return;
    renaming.add(voice.id);
    voice.setName(name).catch(error => {
        if (error.code !== 10003) console.warn('Sprachraum konnte nicht umbenannt werden:', error.code || error.name);
    }).finally(() => renaming.delete(voice.id));
}

async function updateRooms(guild, key, saved, group, save, trace) {
    const fetch = (id) => guild.channels.fetch(id);
    if (saved.textId) chat.channels.delete(saved.textId);
    let waiting = false;
    if (group?.rooms && saved.chatGrace !== (group.chatGrace ?? 0)) {
        saved.chatGrace = group.chatGrace ?? 0;
        await save(saved);
    }
    if (!group && saved.textId && saved.chatGrace > 0 && !saved.deleteTextAt) {
        saved.deleteTextAt = new Date(Date.now() + saved.chatGrace * 60000).toISOString();
        await save(saved);
    }
    const voiceName = group?.game && group.size ? group.game + ' · ' + group.members.length + '/' + group.size : '';
    for (const [field, type] of [
        ['textId', ChannelType.GuildText],
        ['voiceId', ChannelType.GuildVoice]
    ]) {
        if (!group?.rooms || (field === 'voiceId' && group.voice === false)) {
            if (field === 'textId' && !group && saved.textId && Date.parse(saved.deleteTextAt) > Date.now()) {
                waiting = true;
                continue;
            }
            if (
                !group &&
                field === 'voiceId' &&
                saved[field] &&
                guild.channels.cache.get(saved[field])?.members?.size
            ) {
                waiting = true;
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
            if (field === 'textId') {
                delete saved.controlId;
                delete saved.reminderId;
                delete saved.reminderEnd;
            }
            trace('Privaten Raum erstellen', group.category || null, 'Kanäle verwalten, Kanal ansehen, Nachrichten senden, Links einbetten, Nachrichtenverlauf anzeigen und Verbinden');
            const game = group.game?.toLowerCase().replace(/[^a-z0-9äöüß]+/g, '-').replace(/^-|-$/g, '');
            const name = type === ChannelType.GuildVoice && voiceName ? voiceName : 'runde-' + (game || key.slice(-6));
            const room = await guild.channels.create({ name, type, ...(group.category ? { parent: group.category } : {}), permissionOverwrites });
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
    if (!group && saved.textId && saved.deleteTextAt && !saved.chatClosed) {
        trace('Rundenchat abschließen', saved.textId, 'Kanal ansehen und Nachrichten senden');
        await ignoreMissing(async () => {
            const room = await fetch(saved.textId);
            saved.controlId = (await editOrSend(room, saved.controlId, views.chatClosed(saved.deleteTextAt))).id;
            if (saved.reminderId) await ignoreMissing(() => room.messages.delete(saved.reminderId));
        });
        saved.chatClosed = true;
        await save(saved);
    }
    if (waiting) return false;
    if (group?.host && saved.textId) {
        trace('Raumsteuerung veröffentlichen', saved.textId, 'Kanal ansehen, Nachrichten senden und Links einbetten');
        const room = await fetch(saved.textId);
        const voice = saved.voiceId ? await fetch(saved.voiceId) : null;
        if (voice && voiceName) refreshVoiceName(voice, voiceName);
        const panel = views.controls(group, voice);
        const signature = JSON.stringify(panel);
        if (!saved.controlId || saved.controls !== signature) {
            saved.controlId = (await editOrSend(room, saved.controlId, panel)).id;
            saved.controls = signature;
            await save(saved);
        }
        if (saved.reminderId && saved.reminderEnd !== group.end) {
            await ignoreMissing(() => room.messages.delete(saved.reminderId));
            delete saved.reminderId;
            await save(saved);
        }
        const remaining = Date.parse(group.end) - Date.now();
        if (remaining > 0 && remaining <= 600000 && saved.reminderEnd !== group.end) {
            trace('Spielzeit erinnern', saved.textId, 'Kanal ansehen und Nachrichten senden');
            saved.reminderId = (await room.send(views.reminder(group))).id;
            saved.reminderEnd = group.end;
            await save(saved);
        }
        if (group.ai) chat.track(saved.textId, group.plugin, group.id);
    }
    return true;
}

async function updateBoard(guild, saved, group, save, trace) {
    const fetch = id => guild.channels.fetch(id);
    if (saved.message && saved.channel !== group?.channel) {
        if (!group && saved.roundEnd) {
            const board = await fetch(saved.channel).catch(error => {
                if (error.code !== 10003) throw error;
            });
            // Close the public controls even if a separate unpin permission is missing.
            if (board && !saved.closed) {
                trace('Spielersuche abschließen', saved.channel, 'Kanal ansehen, Nachrichten senden und Links einbetten');
                await ignoreMissing(() => board.messages.edit(saved.message, { ...views.endedPost(saved), content: null, embeds: [] }));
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
    if (!group?.channel) return true;
    const payload = group.panel ? views.panel(group) : views.post(group);
    const signature = JSON.stringify(payload);
    trace('Spielersuche veröffentlichen', group.channel, 'Kanal ansehen, Nachrichten senden und Links einbetten');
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
    // The role mention is a line above the container: it pings on the first send only and stays on edits.
    const withIntro = (allowedMentions) => saved.intro
        ? { ...payload, components: [views.text(saved.intro), ...payload.components], allowedMentions }
        : payload;
    if (saved.message) {
        try {
            await board.messages.edit(saved.message, { ...withIntro({ parse: [] }), content: null, embeds: [] });
        } catch (error) {
            if (error.code === NOT_V2) await ignoreMissing(() => board.messages.delete(saved.message));
            else if (error.code !== GONE) throw error;
            delete saved.message;
        }
    }
    if (!saved.message) {
        let mentions = { parse: [] };
        if (
            !saved.announced &&
            group.pingRole &&
            (await require('./pluginRoles').listPluginRoles()).some((r) => r.id === group.pingRole)
        ) {
            saved.intro = '<@&' + group.pingRole + '>';
            mentions = { parse: [], roles: [group.pingRole] };
        }
        saved.message = (await board.send(withIntro(mentions))).id;
        saved.announced = true;
        saved.pinned = false;
    }
    if (group.game && group.end) {
        saved.roundEnd = group.end;
        saved.summary = { game: group.game, subtitle: group.subtitle || group.platform || '', size: group.size, count: group.members.length, start: group.start };
    }
    Object.assign(saved, { channel: group.channel, signature });
    await save(saved);
    await pin();
    return true;
}

let inFlight;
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
    if (!state.isReady || inFlight) return false;
    inFlight = runSync(refresh);
    try {
        return await inFlight;
    } finally {
        inFlight = null;
    }
}

async function runSync(refresh) {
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
                if (!enabled.some(p => key.startsWith(p.id + '_'))) {
                    delete previous.roundEnd;
                    delete previous.chatGrace;
                    delete previous.deleteTextAt;
                }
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
    }
}

module.exports = { commands, handleGroup, syncGroups, reconcile, permissionFailures, postedLink };
