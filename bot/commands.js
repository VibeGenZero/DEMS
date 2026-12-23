/**
 * Slash commands of the bot: registering them with Discord, the event
 * autocomplete and the answers to /events, /register and /unregister.
 * The admin commands /event create and /poll create live in bot/adminCommands.js (B-13),
 * /polls and /event info in bot/infoCommands.js (B-12), /ask in bot/ask.js.
 */
const { ActionRowBuilder, EmbedBuilder, MessageFlags, Routes, SlashCommandBuilder } = require('discord.js');
const { db, collection, doc, getDoc, getDocs, query, where } = require('../firebaseAdmin');
const { buildEventUrl } = require('../utils/eventUrl');
const { isHiddenEvent } = require('../utils/eventListing');
const { loadMemberEvent, departureTitle } = require('./memberEvents');
const { summarizePlaces, formatPlaces } = require('../utils/capacity');
const { debugLog } = require('../utils/debugLog');
const { fitsIntoDiscordModal, getModalFieldLimit } = require('../utils/formFields');
const { getSlots, buildRoster } = require('../utils/slotService');
const { state } = require('./client');
const { isFeatureOn } = require('../ai/settings');

const { getTimezone } = require('../utils/timezone');
const { buildSlotButton, refreshEventAnnouncements } = require('./messages');
const {
    resolveInteractionRoles, checkRegistrationConditions, handleEventRegisterButton, replyWithFailure
} = require('./registration');
const { handleMyEventsCommand } = require('./myEvents');
const {
    handleTemplateAutocomplete, handleEventCreateCommand, handlePollCreateCommand
} = require('./adminCommands');
const { handlePollsCommand, handleEventInfoAutocomplete, handleEventInfoCommand } = require('./infoCommands');
const { handleAskCommand } = require('./ask');

// Discord allows at most five buttons per action row
const BUTTONS_PER_ROW = 5;

/**
 * Build one command with an event option, named in German for German clients.
 *
 * Discord keeps sending the base name as `commandName`, so routing and
 * autocomplete only ever see `register` / `unregister`.
 *
 * @param {string} name -> Base command name.
 * @param {string} germanName -> Name shown to clients with the language "de".
 * @param {string} description -> German description (base and "de").
 * @returns {SlashCommandBuilder} -> The command definition.
 */
function buildEventCommand(name, germanName, description) {
    return new SlashCommandBuilder()
        .setName(name)
        .setNameLocalizations({ de: germanName })
        .setDescription(description)
        .setDescriptionLocalizations({ de: description })
        .addStringOption(opt => opt
            .setName('event')
            .setDescription('Name des Events')
            .setRequired(true)
            .setAutocomplete(true)
        );
}

/**
 * /ask (German /frage): a question to the event assistant about one event.
 *
 * @returns {SlashCommandBuilder} -> The command definition.
 */
function buildAskCommand() {
    return new SlashCommandBuilder()
        .setName('ask')
        .setNameLocalizations({ de: 'frage' })
        .setDescription('Stelle eine Frage zu einem Event')
        .setDescriptionLocalizations({ de: 'Stelle eine Frage zu einem Event' })
        .addStringOption(opt => opt
            .setName('event')
            .setDescription('Name des Events')
            .setDescriptionLocalizations({ de: 'Name des Events' })
            .setRequired(true)
            .setAutocomplete(true))
        .addStringOption(opt => opt
            .setName('question')
            .setNameLocalizations({ de: 'frage' })
            .setDescription('Deine Frage')
            .setDescriptionLocalizations({ de: 'Deine Frage' })
            .setRequired(true)
            .setMaxLength(500));
}

/**
 * Definitions of all slash commands as Discord expects them.
 *
 * @returns {Object[]} -> JSON bodies of /events, /register (/anmelden), /unregister (/abmelden), /my-events (/meine-events),
 *   /polls (/abstimmungen), /ask (/frage) while the event assistant is on for Discord,
 *   and the admin commands /event create (/event erstellen) and /poll create (/abstimmung erstellen).
 */
function buildSlashCommands() {
    return [
        new SlashCommandBuilder()
            .setName('events')
            .setDescription('Zeigt aktive Events an'),
        buildEventCommand('register', 'anmelden', 'Melde dich für ein Event an'),
        buildEventCommand('unregister', 'abmelden', 'Melde dich von einem Event ab'),
        new SlashCommandBuilder()
            .setName('my-events')
            .setNameLocalizations({ de: 'meine-events' })
            .setDescription('Zeigt deine kommenden Anmeldungen')
            .setDescriptionLocalizations({ de: 'Zeigt deine kommenden Anmeldungen' }),
        new SlashCommandBuilder()
            .setName('approvals')
            .setNameLocalizations({ de: 'freigaben' })
            .setDescription('Zeigt deine offenen Anmeldungen zur Entscheidung im Team'),
        new SlashCommandBuilder()
            .setName('polls')
            .setNameLocalizations({ de: 'abstimmungen' })
            .setDescription('Zeigt die offenen Terminabstimmungen')
            .setDescriptionLocalizations({ de: 'Zeigt die offenen Terminabstimmungen' }),
        ...(isFeatureOn('memberDiscord') ? [buildAskCommand()] : []),
        // Admin commands (B-13): visible to everybody, the bot checks the admin role
        new SlashCommandBuilder()
            .setName('event')
            .setNameLocalizations({ de: 'event' })
            .setDescription('Events verwalten (nur Admins)')
            .setDescriptionLocalizations({ de: 'Events verwalten (nur Admins)' })
            .addSubcommand(sub => sub
                .setName('create')
                .setNameLocalizations({ de: 'erstellen' })
                .setDescription('Neues Event als Entwurf anlegen')
                .setDescriptionLocalizations({ de: 'Neues Event als Entwurf anlegen' })
                .addStringOption(opt => opt
                    .setName('template')
                    .setNameLocalizations({ de: 'vorlage' })
                    .setDescription('Vorlage für alle weiteren Einstellungen')
                    .setDescriptionLocalizations({ de: 'Vorlage für alle weiteren Einstellungen' })
                    .setRequired(false)
                    .setAutocomplete(true)))
            // For every member (B-12)
            .addSubcommand(sub => sub
                .setName('info')
                .setNameLocalizations({ de: 'info' })
                .setDescription('Zeigt die Details eines Events')
                .setDescriptionLocalizations({ de: 'Zeigt die Details eines Events' })
                .addStringOption(opt => opt
                    .setName('event')
                    .setDescription('Name des Events')
                    .setDescriptionLocalizations({ de: 'Name des Events' })
                    .setRequired(true)
                    .setAutocomplete(true))),
        new SlashCommandBuilder()
            .setName('poll')
            .setNameLocalizations({ de: 'abstimmung' })
            .setDescription('Terminabstimmungen verwalten (nur Admins)')
            .setDescriptionLocalizations({ de: 'Terminabstimmungen verwalten (nur Admins)' })
            .addSubcommand(sub => sub
                .setName('create')
                .setNameLocalizations({ de: 'erstellen' })
                .setDescription('Neue Terminabstimmung anlegen und posten')
                .setDescriptionLocalizations({ de: 'Neue Terminabstimmung anlegen und posten' }))
    ].map(command => command.toJSON());
}

const commandState = new WeakMap();
const COMMAND_RETRY_MS = 60_000;

/** Reuse the logged-in client and let the periodic group sync retry failed registrations. */
async function registerSlashCommands({ onlyIfChanged = false } = {}) {
    const { client } = state;
    const guildId = process.env.DISCORD_GUILD_ID;
    if (!state.isReady || !client?.user?.id || !guildId) return false;
    let current;
    try {
        const body = [...buildSlashCommands(), ...require('./groups').commands(), ...require('./support').commands()];
        const signature = JSON.stringify([guildId, body]);
        const previous = commandState.get(client);
        if (onlyIfChanged && previous?.signature === signature) {
            if (previous.registered || Date.now() < previous.retryAt) return previous.registered;
        }
        // A rate-limited PUT can outlast the retry period. Start the delay only after failure.
        current = { signature, registered: false, retryAt: Infinity };
        commandState.set(client, current);
        await client.rest.put(Routes.applicationGuildCommands(client.user.id, guildId), { body });
        current.registered = true;
        console.log('✅ Slash Commands registriert');
        return true;
    } catch (err) {
        if (current) current.retryAt = Date.now() + COMMAND_RETRY_MS;
        console.error('❌ Slash Command Registration Error:', err?.message || 'Unknown error');
        return false;
    }
}

/**
 * Register the commands again and redraw the announcements of active events
 * after the event assistant was switched for Discord (switch, provider or
 * model changed), so /ask and „Frage stellen“ appear or disappear.
 *
 * @returns {Promise<boolean>} -> True when done; false while not ready or on errors (logged).
 */
async function refreshAskFeature() {
    if (!state.isReady) return false;
    try {
        const registered = await registerSlashCommands();
        const snapshot = await getDocs(query(collection(db, 'events'), where('status', '==', 'active')));
        for (const eventDoc of snapshot.docs) {
            const { announcements } = eventDoc.data();
            if (Array.isArray(announcements) && announcements.length > 0) await refreshEventAnnouncements(eventDoc.id);
        }
        return registered;
    } catch (err) {
        console.error('refreshAskFeature failed:', err.message);
        return false;
    }
}

/**
 * Offer events while a member types the event option of /register, /unregister, /event or /ask.
 *
 * @param {Object} interaction -> Autocomplete interaction.
 */
async function handleAutocomplete(interaction) {
    // /ask offers the events of /event info: active and not over
    if (interaction.commandName === 'ask') {
        await handleEventInfoAutocomplete(interaction);
        return;
    }
    // /event erstellen offers templates (B-13), /event info events (B-12)
    if (interaction.commandName === 'event') {
        if (interaction.options.getSubcommand() === 'info') await handleEventInfoAutocomplete(interaction);
        else await handleTemplateAutocomplete(interaction);
        return;
    }
    // Show events for /register autocomplete (for choosing which event link to get)
    if (interaction.commandName === 'register') {
        try {
            const q = query(collection(db, 'events'), where('status', '==', 'active'));
            const snapshot = await getDocs(q);
            const focused = interaction.options.getFocused().toLowerCase();
            const choices = [];
            snapshot.forEach(d => {
                const ev = d.data();
                if (!isHiddenEvent(ev) && ev.title.toLowerCase().includes(focused)) {
                    choices.push({ name: ev.title.substring(0, 100), value: d.id });
                }
            });
            await interaction.respond(choices.slice(0, 25));
        } catch {
            await interaction.respond([]);
        }
    }
    if (interaction.commandName === 'unregister') {
        try {
            const userId = interaction.user.id;
            // Find events the user is registered for
            const regQ = query(collection(db, 'registrations'), where('userId', '==', userId));
            const regSnapshot = await getDocs(regQ);
            const eventIds = new Set();
            regSnapshot.forEach(regDoc => {
                eventIds.add(regDoc.data().eventId);
            });

            if (eventIds.size === 0) {
                return interaction.respond([]);
            }

            // Get event details
            const focused = interaction.options.getFocused().toLowerCase();
            const choices = [];
            for (const eventId of eventIds) {
                const ev = await loadMemberEvent(eventId);
                if (ev && ev.title.toLowerCase().includes(focused)) {
                    choices.push({ name: ev.title.substring(0, 100), value: eventId });
                }
            }
            await interaction.respond(choices.slice(0, 25));
        } catch {
            await interaction.respond([]);
        }
    }
}

/**
 * Handle /register (German client: /anmelden) for one event.
 *
 * Events without slots take the path of the "Anmelden" button. Slot events
 * are checked the same way and then answer privately with one button per
 * slot; a click continues in handleEventSlotButton like on the announcement.
 *
 * @param {import('discord.js').ChatInputCommandInteraction} interaction -> The slash command.
 * @param {string} eventId -> The event document ID from the autocomplete option.
 * @returns {Promise<void>} -> Resolves once the interaction was answered.
 */
async function handleRegisterCommand(interaction, eventId) {
    debugLog('bot.registerCommand', { eventId, userId: interaction.user.id });

    const event = await loadMemberEvent(eventId);
    if (!event) {
        return interaction.reply({ content: '❌ Event nicht gefunden.', flags: MessageFlags.Ephemeral });
    }

    const slots = getSlots(event);
    if (slots.length === 0) {
        return handleEventRegisterButton(interaction, eventId);
    }

    const roleIds = await resolveInteractionRoles(interaction);
    const conditionError = await checkRegistrationConditions({ event, eventId, userId: interaction.user.id, roleIds });
    if (conditionError) {
        return interaction.reply({ content: `❌ ${conditionError}`, flags: MessageFlags.Ephemeral });
    }

    if (!fitsIntoDiscordModal(event)) {
        return interaction.reply({
            content: `📝 Für dieses Event ist das Formular zu umfangreich für Discord (max. ${getModalFieldLimit(event)} Felder). Bitte melde dich hier an: ${buildEventUrl(eventId)}`,
            flags: MessageFlags.Ephemeral
        });
    }

    const { loadEventRegistrations } = require('../utils/eventUtils');
    const roster = buildRoster(event, await loadEventRegistrations(eventId));
    const rows = [];
    for (let i = 0; i < slots.length; i += BUTTONS_PER_ROW) {
        const buttons = slots.slice(i, i + BUTTONS_PER_ROW).map(slot => buildSlotButton(eventId, slot, roster));
        rows.push(new ActionRowBuilder().addComponents(buttons));
    }

    await interaction.reply({
        content: `Wähle deine Rolle für **${event.title}**:`,
        components: rows,
        flags: MessageFlags.Ephemeral
    });
}

/**
 * Answer the slash commands /events, /register, /unregister and /my-events.
 *
 * @param {Object} interaction -> Chat input command interaction.
 */
async function handleChatCommand(interaction) {
    if (interaction.commandName === 'approvals') {
        try { await require('./approvalQueue').handleQueue(interaction); }
        catch { await replyWithFailure(interaction, 'Die Teamansicht konnte nicht geladen werden.'); }
        return;
    }
    // A question to the event assistant
    if (interaction.commandName === 'ask') {
        await handleAskCommand(interaction);
        return;
    }
    // Open date polls (B-12)
    if (interaction.commandName === 'polls') {
        await handlePollsCommand(interaction);
        return;
    }
    // /event info for every member (B-12)
    if (interaction.commandName === 'event' && interaction.options.getSubcommand() === 'info') {
        await handleEventInfoCommand(interaction);
        return;
    }
    // Admin commands (B-13)
    if ((interaction.commandName === 'event' || interaction.commandName === 'poll') && interaction.options.getSubcommand() === 'create') {
        if (interaction.commandName === 'event') await handleEventCreateCommand(interaction);
        else await handlePollCreateCommand(interaction);
        return;
    }
    // /events command
    if (interaction.commandName === 'events') {
        try {
            // Fetch active events without orderBy to avoid composite index
            const q = query(collection(db, 'events'), where('status', '==', 'active'));
            const snapshot = await getDocs(q);

            const events = snapshot.docs.map(d => ({ ...d.data(), id: d.id })).filter(event => !isHiddenEvent(event));
            if (!events.length) {
                return interaction.reply({ content: '📭 Keine aktiven Events vorhanden.', flags: MessageFlags.Ephemeral });
            }

            events.sort((a, b) => {
                const dateA = a.startDate || '';
                const dateB = b.startDate || '';
                return dateA.localeCompare(dateB);
            });

            // Registrations of all events in one query, for the places sentence
            const registrationsByEvent = {};
            (await getDocs(collection(db, 'registrations'))).forEach(regDoc => {
                const registration = regDoc.data();
                (registrationsByEvent[registration.eventId] ||= []).push(registration);
            });

            const embeds = [];
            const maxEmbeds = Math.min(events.length, 10); // Max 10 embeds per message

            for (let i = 0; i < maxEmbeds; i++) {
                const ev = events[i];
                const embed = new EmbedBuilder()
                    .setTitle(ev.title)
                    .setColor(0x8b5cf6)
                    // Discord refuses an empty description; one event without a text broke the whole list
                    .setDescription((ev.description || 'Keine Beschreibung.').substring(0, 200))
                    .addFields(
                        { name: '📅 Datum', value: ev.startDate ? new Date(ev.startDate).toLocaleString('de-DE', { timeZone: getTimezone() }) : 'TBD', inline: true },
                        { name: '👥 Plätze', value: formatPlaces(summarizePlaces(registrationsByEvent[ev.id] || [], ev.maxParticipants)), inline: true },
                        { name: '🔗 Link', value: `[Zur Anmeldung](${buildEventUrl(ev.id)})`, inline: true }
                    );
                if (ev.category) embed.setFooter({ text: ev.category });
                embeds.push(embed);
            }

            await interaction.reply({ embeds });
        } catch (err) {
            console.error('Slash /events error:', err);
            await interaction.reply({ content: '❌ Fehler beim Laden der Events.', flags: MessageFlags.Ephemeral });
        }
    }

    // /register command (/anmelden) -> same flow as the "Anmelden" and slot buttons (B-03)
    if (interaction.commandName === 'register') {
        try {
            await handleRegisterCommand(interaction, interaction.options.getString('event'));
        } catch (err) {
            console.error('Slash /register error:', err);
            await replyWithFailure(interaction);
        }
    }

    // /my-events command (/meine-events, B-04)
    if (interaction.commandName === 'my-events') {
        try {
            await handleMyEventsCommand(interaction);
        } catch (err) {
            console.error('Slash /my-events error:', err);
            await replyWithFailure(interaction, '❌ Fehler beim Laden deiner Events.');
        }
    }

    // /unregister command
    if (interaction.commandName === 'unregister') {
        try {
            // Acknowledge first -> clean-up and waitlist DMs can exceed Discord's 3 second limit
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const eventId = interaction.options.getString('event');
            const userId = interaction.user.id;

            // Get event details
            const eventSnap = await getDoc(doc(db, 'events', eventId));
            if (!eventSnap.exists()) {
                return interaction.editReply({ content: '❌ Event nicht gefunden.' });
            }

            const event = eventSnap.data();

            const { unregisterUserFromEvent } = require('../utils/registrationService');
            const result = await unregisterUserFromEvent({ eventId, userId });
            if (!result.ok) {
                return interaction.editReply({ content: `⚠️ ${result.error}` });
            }

            const embed = new EmbedBuilder()
                .setTitle('✅ Abmeldung erfolgreich')
                .setColor(0x22c55e)
                    .setDescription(`Du wurdest erfolgreich von **${departureTitle(result.event || event)}** abgemeldet.`)
                .setTimestamp();

            await interaction.editReply({ embeds: [embed] });
        } catch (err) {
            console.error('Slash /unregister error:', err);
            try {
                if (interaction.deferred) {
                    await interaction.editReply({ content: '❌ Fehler bei der Abmeldung.' });
                } else {
                    await interaction.reply({ content: '❌ Fehler bei der Abmeldung.', flags: MessageFlags.Ephemeral });
                }
            } catch { /* interaction already expired */ }
        }
    }
}

module.exports = {
    buildSlashCommands,
    registerSlashCommands,
    refreshAskFeature,
    handleAutocomplete,
    handleRegisterCommand,
    handleChatCommand
};
