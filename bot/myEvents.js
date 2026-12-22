/**
 * /my-events (German client: /meine-events, B-04): private overview of the
 * member's upcoming registrations with "Abmelden" (asks first), "Slot
 * wechseln" and "Zum Event". Confirming and switching reuse the slot_leave
 * and slot_switch handlers of bot/registration.js.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, escapeMarkdown } = require('discord.js');
const { db, collection, getDocs, query, where } = require('../firebaseAdmin');
const { debugLog } = require('../utils/debugLog');
const { buildProfileEvents } = require('../utils/profileEvents');
const { buildDashboard } = require('../utils/dashboard');
const { eligibilityError } = require('../utils/eventRequirements');
const { waitlistPositions } = require('../utils/capacity');
const { getSlots, countSlotOccupancy, hasFreePlace } = require('../utils/slotService');
const { isHiddenEvent, isRegistrationClosed, isUnregisterClosed, parseDate } = require('../utils/eventListing');
const { loadMemberEvent } = require('./memberEvents');
const { buildEventUrl, buildSiteUrl } = require('../utils/eventUrl');
const { DEMS_ACCENT } = require('./layout');
const { formatDeadline } = require('./waitlistOffers');
const {
    MY_LEAVE_PREFIX, MY_LEAVE_CANCEL_PREFIX, MY_SWITCH_PREFIX, SLOT_LEAVE_PREFIX, SLOT_SWITCH_PREFIX
} = require('./constants');
const { getTimezone } = require('../utils/timezone');

// Entries listed in one overview -> 29 of Discord's 40 components
const MY_EVENTS_MAX = 5;
// Discord allows at most five buttons per action row
const BUTTONS_PER_ROW = 5;
// Statuses that hold a place and may move to another slot
const SWITCHABLE_STATUSES = ['accepted', 'pending'];

/**
 * Load the member's registrations for events that are still coming up.
 *
 * Same rules as the profile page (routes/user.js): over, cancelled and
 * archived events are left out, the next event comes first, waitlisted
 * registrations of active events carry their place.
 *
 * @param {string} userId -> Discord user ID of the member.
 * @returns {Promise<Array<{ entry: Object, registration: Object, event: Object }>>} -> Profile entry (utils/profileEvents.js), raw registration with `id` and the event data.
 */
async function loadUpcomingRegistrations(userId, roles) {
    const { loadEventRegistrations, loadUserParticipations } = require('../utils/eventUtils');
    const [active, registrations] = await Promise.all([
        getDocs(query(collection(db, 'events'), where('status', '==', 'active'))),
        loadUserParticipations(userId)
    ]);
    const eventsById = new Map();
    for (const row of active.docs) {
        const event = row.data();
        if (!isHiddenEvent(event)) eventsById.set(row.id, event);
    }
    const user = { id: userId, roles };
    const { tasks, nextEvent } = buildDashboard({ user, participations: registrations, eventsById });
    const offers = new Set(tasks.filter(row => row.type === 'offer').map(row => row.id));
    const waitlistPositionsById = new Map();
    for (const registration of registrations) {
        const event = eventsById.get(registration.eventId);
        if (!event) continue;
        if ((registration.status === 'offered' && !offers.has(registration.eventId)) || await eligibilityError(event, user)) {
            eventsById.delete(registration.eventId);
            continue;
        }
        if (registration.status !== 'waitlisted' || eventsById.get(registration.eventId)?.status !== 'active') continue;
        const position = waitlistPositions(await loadEventRegistrations(registration.eventId)).get(registration.id);
        if (position) waitlistPositionsById.set(registration.id, position);
    }

    const registrationsById = new Map(registrations.map(registration => [registration.id, registration]));
    const { upcoming } = buildProfileEvents(registrations, eventsById, new Date(), waitlistPositionsById);
    return upcoming.map(entry => {
        const registration = registrationsById.get(entry.id);
        return { entry, registration, event: eventsById.get(registration.eventId), next: nextEvent?.id === registration.eventId };
    });
}

/**
 * Status line of one entry.
 *
 * @param {Object} entry -> Profile entry with `status` and `waitlistPosition`.
 * @returns {string} -> German status with its symbol.
 */
function formatStatus(entry) {
    if (entry.status === 'offered') {
        return entry.offerExpiresAt ? `⏳ Platz angeboten – bestätigen bis ${formatDeadline(entry.offerExpiresAt)}` : '⏳ Platz angeboten';
    }
    if (entry.status === 'pending') return '📋 Anfrage ausstehend';
    // „Vielleicht“ takes no place (B-17)
    if (entry.status === 'tentative') return '🤔 Vielleicht (Ersatzbank)';
    if (entry.status === 'rejected') return '❌ Abgelehnt';
    if (entry.status === 'waitlisted') {
        const place = entry.waitlistPosition;
        return place ? `🕒 Warteliste – Platz ${place.position} von ${place.total}` : '🕒 Warteliste';
    }
    return '✅ Angemeldet';
}

/**
 * Status line with the held slot or the slot wish, as /my-events and
 * /event info (B-12) show it.
 *
 * @param {Object} entry -> Profile entry with `status`, `waitlistPosition` and `slot`.
 * @returns {string} -> e.g. "✅ Angemeldet · ⚔️ Schaden".
 */
function formatStatusWithSlot(entry) {
    let status = formatStatus(entry);
    if (entry.slot) {
        const label = [entry.slot.emoji, entry.slot.name].filter(Boolean).join(' ');
        status += entry.slot.wish ? ` · Wunsch: ${label}` : ` · ${label}`;
    }
    return status;
}

/**
 * Text block of one entry: title, start, status and slot.
 *
 * @param {{ entry: Object, event: Object }} item -> Loaded registration.
 * @returns {string} -> Discord markdown.
 */
function formatEntry({ entry, event, next }) {
    const start = parseDate(event.startDate);
    const lines = [`**${escapeMarkdown(String(event.title || ''))}**`];
    if (start) lines.push(`📅 ${start.toLocaleString('de-DE', { timeZone: getTimezone() })}`);
    if (next) lines.unshift('Nächster Termin');
    lines.push(formatStatusWithSlot(entry) + (entry.asGuest ? ' · Als Gast' : ''));
    return lines.join('\n');
}

/**
 * Buttons of one entry; deadlines and the status take "Abmelden" and "Slot wechseln" away.
 *
 * @param {{ registration: Object, event: Object }} item -> Loaded registration.
 * @returns {ButtonBuilder[]} -> One to three buttons, "Zum Event" always last.
 */
function buildEntryButtons({ registration, event }) {
    const eventId = registration.eventId;
    const buttons = [];
    // The bench may always leave (B-17)
    if (!registration.asGuest && registration.status === 'offered' && Date.parse(registration.offer?.expiresAt) > Date.now()) {
        buttons.push(new ButtonBuilder().setCustomId('my_offer_accept:' + registration.id).setLabel('Platz annehmen').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('my_offer_decline:' + registration.id).setLabel('Ablehnen').setStyle(ButtonStyle.Secondary));
    } else if (!registration.asGuest && !['rejected', 'offered'].includes(registration.status) &&
        (registration.status === 'tentative' || !isUnregisterClosed(event))) {
        buttons.push(new ButtonBuilder()
            .setCustomId(`${MY_LEAVE_PREFIX}:${eventId}`)
            .setLabel('Abmelden')
            .setStyle(ButtonStyle.Danger));
    }
    const canSwitch = getSlots(event).length > 0
        && registration.slotId
        && SWITCHABLE_STATUSES.includes(registration.status)
        && !isRegistrationClosed(event);
    if (canSwitch) {
        buttons.push(new ButtonBuilder()
            .setCustomId(`${MY_SWITCH_PREFIX}:${eventId}`)
            .setLabel('Slot wechseln')
            .setStyle(ButtonStyle.Secondary));
    }
    buttons.push(new ButtonBuilder()
        .setLabel('Zum Event')
        .setStyle(ButtonStyle.Link)
        .setURL(buildEventUrl(eventId)));
    return buttons;
}

/**
 * The private answer of /my-events.
 *
 * @param {Array<{ entry: Object, registration: Object, event: Object }>} items -> Result of loadUpcomingRegistrations().
 * @returns {Object} -> Reply payload: a V2 container with up to five entries, or a plain notice without any.
 */
function buildMyEventsMessage(items) {
    if (items.length === 0) {
        return {
            content: `📭 Du bist für kein kommendes Event angemeldet. Zur Übersicht: ${buildSiteUrl('events')}`,
            flags: MessageFlags.Ephemeral
        };
    }

    const container = new ContainerBuilder()
        .setAccentColor(DEMS_ACCENT)
        .addTextDisplayComponents(text => text.setContent('## 📅 Deine Events'));
    const priority = item => item.next ? 0 : item.entry.status === 'offered' ? 1 : 2;
    for (const item of [...items].sort((a, b) => priority(a) - priority(b)).slice(0, MY_EVENTS_MAX)) {
        container
            .addTextDisplayComponents(text => text.setContent(formatEntry(item)))
            .addActionRowComponents(row => row.addComponents(...buildEntryButtons(item)));
    }
    const hidden = items.length - MY_EVENTS_MAX;
    if (hidden > 0) {
        container.addTextDisplayComponents(text => text.setContent(
            `… und ${hidden} weitere — alle auf deiner Profilseite: ${buildSiteUrl('profile')}`
        ));
    }

    return { flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, components: [container], allowedMentions: { parse: [] } };
}

/**
 * Answer /my-events with the member's overview.
 *
 * @param {import('discord.js').ChatInputCommandInteraction} interaction -> The slash command.
 * @returns {Promise<void>}
 */
async function handleMyEventsCommand(interaction) {
    debugLog('bot.myEvents', { userId: interaction.user.id });
    const roles = await require('./registration').resolveInteractionRoles(interaction);
    const items = await loadUpcomingRegistrations(interaction.user.id, roles);
    await interaction.reply(buildMyEventsMessage(items));
}

/** Recheck the offer using the same locked command as the website.
 * @param {object} interaction -> Private member panel button.
 * @param {string} registrationId -> Offered place.
 * @param {boolean} confirm -> Whether to accept.
 * @returns {Promise<void>} -> Private outcome.
 */
async function handlePanelOffer(interaction, registrationId, confirm) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { confirmOffer, declineOffer } = require('../utils/waitlistOffers');
    const roles = await require('./registration').resolveInteractionRoles(interaction);
    const result = await (confirm ? confirmOffer : declineOffer)({ registrationId, userId: interaction.user.id, roles });
    const accepted = result.status === 'pending' ? 'Deine Anfrage wird geprüft.' : 'Du bist angemeldet.';
    const content = result.ok ? (confirm ? accepted : 'Platz freigegeben.') : result.error || 'Dieses Angebot ist für dich nicht mehr verfügbar.';
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
}

/**
 * "Abmelden" in the overview: ask first. "Ja, abmelden" is the slot_leave
 * button, so confirming runs handleSlotLeaveButton unchanged.
 *
 * @param {import('discord.js').ButtonInteraction} interaction -> The button interaction.
 * @param {string} eventId -> The event document ID.
 * @returns {Promise<void>}
 */
async function handleMyLeaveButton(interaction, eventId) {
    const event = await loadMemberEvent(eventId);
    const { loadEventRegistrations } = require('../utils/eventUtils');
    const own = event?.status === 'active' && (await loadEventRegistrations(eventId)).find(row => row.userId === interaction.user.id);
    if (!own || own.status === 'rejected' || (own.status !== 'tentative' && isUnregisterClosed(event))) {
        return interaction.reply({ content: '❌ Event nicht gefunden.', flags: MessageFlags.Ephemeral });
    }
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`${SLOT_LEAVE_PREFIX}:${eventId}`)
            .setLabel('Ja, abmelden')
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId(`${MY_LEAVE_CANCEL_PREFIX}:${eventId}`)
            .setLabel('Abbrechen')
            .setStyle(ButtonStyle.Secondary)
    );
    await interaction.reply({
        content: `Wirklich von **${escapeMarkdown(String(event.title || ''))}** abmelden?`,
        components: [row],
        flags: MessageFlags.Ephemeral
    });
}

/**
 * "Abbrechen" in the confirmation: nothing changes.
 *
 * @param {import('discord.js').ButtonInteraction} interaction -> The button interaction.
 * @returns {Promise<void>}
 */
async function handleMyLeaveCancelButton(interaction) {
    await interaction.update({ content: 'Abmeldung abgebrochen.', components: [] });
}

/**
 * "Slot wechseln" in the overview: one "Zu <Slot> wechseln" button per other
 * slot with a free place. They are slot_switch buttons, so a click runs
 * handleSlotSwitchButton unchanged (which checks everything again).
 *
 * @param {import('discord.js').ButtonInteraction} interaction -> The button interaction.
 * @param {string} eventId -> The event document ID.
 * @returns {Promise<void>}
 */
async function handleMySwitchButton(interaction, eventId) {
    const event = await loadMemberEvent(eventId);
    if (event?.status !== 'active' || isRegistrationClosed(event) ||
        await eligibilityError(event, { id: interaction.user.id, roles: await require('./registration').resolveInteractionRoles(interaction) })) {
        return interaction.reply({ content: '❌ Event nicht gefunden.', flags: MessageFlags.Ephemeral });
    }

    const { loadEventRegistrations } = require('../utils/eventUtils');
    const registrations = await loadEventRegistrations(eventId);
    const own = registrations.find(registration => registration.userId === interaction.user.id);
    if (!own || !SWITCHABLE_STATUSES.includes(own.status) || !own.slotId) {
        return interaction.reply({ content: '❌ Du bist für dieses Event nicht angemeldet.', flags: MessageFlags.Ephemeral });
    }

    const slots = getSlots(event);
    const occupancy = countSlotOccupancy(slots, registrations);
    const buttons = slots
        .filter(slot => slot.id !== own.slotId && hasFreePlace(slot, occupancy))
        .map(slot => {
            const button = new ButtonBuilder()
                .setCustomId(`${SLOT_SWITCH_PREFIX}:${eventId}:${slot.id}`)
                .setLabel(`Zu ${slot.name} wechseln`)
                .setStyle(ButtonStyle.Primary);
            if (slot.emoji) button.setEmoji(slot.emoji);
            return button;
        });
    if (buttons.length === 0) {
        return interaction.reply({ content: 'Gerade ist kein anderer Slot frei.', components: [], flags: MessageFlags.Ephemeral });
    }

    const rows = [];
    for (let i = 0; i < buttons.length; i += BUTTONS_PER_ROW) {
        rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + BUTTONS_PER_ROW)));
    }
    await interaction.reply({
        content: `In welchen Slot möchtest du bei **${escapeMarkdown(String(event.title || ''))}** wechseln?`,
        components: rows,
        flags: MessageFlags.Ephemeral
    });
}

module.exports = {
    formatStatusWithSlot,
    loadUpcomingRegistrations,
    buildMyEventsMessage,
    handleMyEventsCommand,
    handlePanelOffer,
    handleMyLeaveButton,
    handleMyLeaveCancelButton,
    handleMySwitchButton
};
