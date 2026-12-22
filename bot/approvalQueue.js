/** Ephemeral queue shared with the event-scoped approval buttons. */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, escapeMarkdown } = require('discord.js');
const { db, doc, getDoc, getDocs, collection, query, where } = require('../firebaseAdmin');
const { canManageEvent } = require('../utils/eventAccess');
const { getEffectivePermissions } = require('../utils/permissions');
const { isEventOver } = require('../utils/eventListing');
const { hasAdministratorPermission, isDemsAdmin } = require('../utils/adminAccess');
const { fitText } = require('./layout');
const { resolveInteractionRoles } = require('./registration');

const DENIED = 'Keine Berechtigung für diese Anmeldung.';
const ALREADY = 'Diese Anmeldung wurde bereits entschieden.';
const PAGE_LIMIT = 1;
const decisions = { accept: 'accepted', reject: 'rejected', waitlist: 'waitlisted' };
const labels = { accept: 'Annehmen', reject: 'Ablehnen', waitlist: 'Warteliste' };

/** Read the current guild member from this incoming interaction, never the original author.
 * @param {object} interaction -> Guild command or button.
 * @returns {Promise<object|null>} -> Current actor or no access.
 */
async function approvalActor(interaction) {
    const { user, member, guildId } = interaction;
    if (!member || member.pending || !user?.id || (member.id && member.id !== user.id) ||
        (guildId != null && guildId !== process.env.DISCORD_GUILD_ID)) return null;
    const roles = await resolveInteractionRoles(interaction);
    const isAdmin = isDemsAdmin({ roleIds: roles, isAdministrator: hasAdministratorPermission(interaction.memberPermissions) });
    return { id: user.id, isAdmin, roles, displayName: member.displayName || user.globalName || user.username };
}

function button(label, id, style = ButtonStyle.Secondary, disabled = false) {
    return new ButtonBuilder().setLabel(label).setCustomId(id).setStyle(style).setDisabled(disabled);
}

async function visibleRequests(actor) {
    const [active, pending, permissions] = await Promise.all([
        getDocs(query(collection(db, 'events'), where('status', '==', 'active'))),
        getDocs(query(collection(db, 'registrations'), where('status', '==', 'pending'))),
        getEffectivePermissions(actor)
    ]);
    const visible = new Map();
    for (const row of active.docs) {
        const event = row.data();
        if (!isEventOver(event) && canManageEvent({ ...actor, permissions }, event, 'registrations')) visible.set(row.id, event);
    }
    return pending.docs.map(row => ({ ...row.data(), id: row.id })).filter(row => visible.has(row.eventId))
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id))
        .map(row => ({ ...row, eventTitle: visible.get(row.eventId).title }));
}

async function panel(actor, page = 0, notice = '') {
    const result = { components: [], allowedMentions: { parse: [] } };
    const rows = actor ? await visibleRequests(actor) : [];
    const intro = notice ? notice + '\n' : '';
    if (!rows.length) return { ...result, content: intro + 'Keine offenen Anmeldungen für dich.' };
    const index = Math.min(Math.max(0, page), Math.ceil(rows.length / PAGE_LIMIT) - 1);
    const lines = [intro + '**Offene Anmeldungen** · ' + (index + 1) + ' von ' + Math.ceil(rows.length / PAGE_LIMIT)];
    const entries = rows.slice(index * PAGE_LIMIT, (index + 1) * PAGE_LIMIT);
    // Keep a single actionable record on each page so Discord can show the title and applicant beside the decision.
    for (const row of entries) {
        const title = fitText(escapeMarkdown(String(row.eventTitle || 'Event')), 160);
        const name = fitText(escapeMarkdown(String(row.userName || 'Mitglied')), 100);
        lines.push('**' + title + '** · ' + name);
        const suffix = ':' + row.id + ':' + row.eventId + ':' + index + ':' + (row.statusRevision || 0);
        result.components.push(new ActionRowBuilder().addComponents(
            button(labels.accept, 'qa' + suffix, ButtonStyle.Success),
            button(labels.reject, 'qr' + suffix, ButtonStyle.Danger),
            button(labels.waitlist, 'qw' + suffix)
        ));
    }
    if (rows.length > PAGE_LIMIT) {
        result.components.push(new ActionRowBuilder().addComponents(
            button('Zurück', 'queue:' + (index - 1), ButtonStyle.Secondary, index === 0),
            button('Weiter', 'queue:' + (index + 1), ButtonStyle.Secondary, (index + 1) * PAGE_LIMIT >= rows.length)
        ));
    }
    return { ...result, content: lines.join('\n') };
}

/** Authorize and decide a pending registration under the web mutation service's event lock.
 * @param {object} input -> Actor, registration and event identity, requested outcome and optional revision.
 * @returns {Promise<object>} -> Outcome without leaking the decision on unrelated dates.
 */
async function decide({ actor, registrationId, eventId, status, revision }) {
    if (!actor || !Object.values(decisions).includes(status)) return { code: 'forbidden' };
    if (!eventId) {
        // Legacy messages have no event binding. Only admins may resolve the original record.
        if (!actor.isAdmin) return { code: 'forbidden' };
        eventId = (await getDoc(doc(db, 'registrations', registrationId))).data()?.eventId;
        if (!eventId) return { code: 'not_found', error: 'Anmeldung nicht gefunden' };
    }
    const { changeRegistrationStatus } = require('../utils/registrationStatus');
    return changeRegistrationStatus({ registrationId, status, actor, expectStatus: 'pending', expectedEventId: eventId,
        expectedRevision: revision, requireActive: true });
}

/** Serve only ephemeral interactions. Each page is built again after a decision.
 * @param {object} interaction -> Command, pagination or decision button.
 * @returns {Promise<void>} -> Settles after the private update.
 */
async function handleQueue(interaction) {
    if (interaction.isButton()) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const actor = await approvalActor(interaction);
    const denied = { content: DENIED, components: [], allowedMentions: { parse: [] } };
    if (!actor) return interaction.editReply(denied);
    const [action, registrationId, eventId, page, revision] = (interaction.customId || '').split(':');
    if (!action || action === 'queue') {
        return interaction.editReply(await panel(actor, Number.parseInt(registrationId, 10) || 0));
    }
    const decision = { qa: 'accept', qr: 'reject', qw: 'waitlist' }[action];
    if (!eventId || !registrationId || !decision || !/^\d+$/.test(revision)) return interaction.editReply(denied);
    const result = await decide({ actor, registrationId, eventId, status: decisions[decision], revision: Number(revision) });
    if (['not_found', 'forbidden'].includes(result.code)) return interaction.editReply(denied);
    const notice = result.ok ? 'Entscheidung gespeichert.' + (result.warning ? ' ' + result.warning : '')
        : result.code === 'already_decided' ? ALREADY : result.error || 'Die Entscheidung konnte nicht gespeichert werden.';
    await interaction.editReply(await panel(actor, Number.parseInt(page, 10) || 0, notice));
}

module.exports = { approvalActor, decide, handleQueue };
