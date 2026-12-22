/** Ticket bodies are read on demand via ephemeral replies, never placed on persistent channel messages. */
const {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, ModalBuilder,
    PermissionFlagsBits, SlashCommandBuilder, TextInputBuilder, TextInputStyle, escapeMarkdown
} = require('discord.js');
const { state } = require('./client');
const hidden = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
const labels = { open: 'Offen', working: 'In Bearbeitung', closed: 'Geschlossen' };
const categories = { allgemein: 'Allgemein', technik: 'Technik', event: 'Event', moderation: 'Moderation' };
const unavailable = 'Die Anfrage ist nicht verfügbar oder du hast keinen Zugriff mehr.';
const button = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder()
    .setCustomId('support:' + id).setLabel(label).setStyle(style);
const row = (...buttons) => new ActionRowBuilder().addComponents(...buttons);
const stamp = date => new Date(date).toLocaleString('de-DE', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC';

function provider() {
    try { return require('../plugin-sdk').pluginHost().supportProvider(); }
    catch { return null; }
}

function commands() {
    return provider() ? [new SlashCommandBuilder().setName('support')
        .setDescription('Eine private Anfrage eröffnen oder deine Anfragen lesen').toJSON()] : [];
}

/** Refresh the opt-in command on activation or removal. */
async function refreshSupportCommands() {
    if (!state.isReady) return false;
    try {
        await require('./commands').registerSlashCommands();
        return true;
    } catch { return false; }
}

/** Refuse inherited public access, unrelated role/member grants and channels outside this guild. */
function isRestricted(channel, guildId, me, teamRole) {
    if (!me || channel?.type !== ChannelType.GuildText || channel.guildId !== guildId || teamRole === guildId) return false;
    const view = PermissionFlagsBits.ViewChannel;
    const entries = channel.permissionOverwrites?.cache;
    if (!entries?.get(guildId)?.deny.has(view) || !entries.get(teamRole)?.allow.has(view)) return false;
    if ([...entries.values()].some(entry => entry.allow.has(view) && ![me.id, teamRole].includes(entry.id))) return false;
    return !!channel.permissionsFor(me)?.has([view, PermissionFlagsBits.SendMessages]);
}

function notice(ticketId, messageId) {
    return {
        content: 'Es gibt eine neue Supportnachricht. Den Inhalt siehst du nur nach der Zugriffsprüfung.',
        components: [row(button('view:' + ticketId, 'Privat öffnen'))],
        allowedMentions: { parse: [] }, nonce: messageId.replace(/-/g, '').slice(0, 24), enforceNonce: true
    };
}

/** A single neutral button in the configured private channel. There is deliberately no fallback target. */
async function sendSupportSignal({ ticketId, messageId, teamRole, teamChannel }) {
    if (!state.isReady) return null;
    try {
        const guild = await state.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
        const [channel, me, role] = await Promise.all([
            guild.channels.fetch(teamChannel, { force: true }),
            guild.members.fetch({ user: state.client.user.id, force: true }),
            guild.roles.fetch(teamRole, { force: true })
        ]);
        if (!role || role.managed || !isRestricted(channel, guild.id, me, teamRole)) return null;
        const sent = await channel.send(notice(ticketId, messageId));
        return sent.id || null;
    } catch { return null; }
}

function modal(ticketId) {
    const dialog = new ModalBuilder().setCustomId('support:submit:' + (ticketId || 'new'))
        .setTitle(ticketId ? 'Privat antworten' : 'Private Supportanfrage');
    if (!ticketId) {
        dialog.addComponents(row(new TextInputBuilder().setCustomId('category').setLabel('Kategorie')
            .setPlaceholder('Allgemein, Technik, Event oder Moderation').setStyle(TextInputStyle.Short)
            .setValue('Allgemein').setMaxLength(20).setRequired(true)));
    }
    dialog.addComponents(row(new TextInputBuilder().setCustomId('body').setLabel('Nachricht')
        .setStyle(TextInputStyle.Paragraph).setMaxLength(1400).setRequired(true)));
    return dialog;
}

function overview(tickets, requested) {
    const offset = Math.min(requested, Math.max(0, Math.floor((tickets.length - 1) / 4) * 4));
    const actions = [button('new', 'Neue Anfrage', ButtonStyle.Primary)];
    if (offset > 0) actions.push(button('list::' + (offset - 4), 'Zurück'));
    if (offset + 4 < tickets.length) actions.push(button('list::' + (offset + 4), 'Weiter'));
    return {
        content: tickets.length ? '**Private Anfragen**' : 'Du hast derzeit keine privaten Anfragen.',
        components: [...tickets.slice(offset, offset + 4).map(ticket => row(button('view:' + ticket.id,
            categories[ticket.category] + ' · ' + labels[ticket.status] + ' · ' + stamp(ticket.updatedAt)))), row(...actions)]
    };
}

function ticketView(ticket, requested) {
    const history = ticket.messages.filter(message => !message.internal);
    const index = Math.max(0, history.length - 1 - requested);
    const message = history[index];
    const actions = [button('list', 'Übersicht')];
    if (index > 0) actions.push(button('view:' + ticket.id + ':' + (requested + 1), 'Älter'));
    if (requested > 0) actions.push(button('view:' + ticket.id + ':' + (requested - 1), 'Neuer'));
    if (ticket.status !== 'closed') actions.push(button('reply:' + ticket.id, 'Antworten', ButtonStyle.Primary));
    const body = escapeMarkdown(message?.text || '').replaceAll('@', '@\u200b');
    return {
        content: [
            '**' + categories[ticket.category] + ' · ' + labels[ticket.status] + '**',
            (message?.staff ? 'Supportteam' : 'Mitglied') + ' · Nachricht ' + (index + 1) + ' von ' + history.length,
            body.length <= 1550 ? body : body.slice(0, 1550) + '… (vollständiger Text auf der Website)',
            ticket.warning
        ].filter(Boolean).join('\n\n'),
        components: [row(...actions)]
    };
}

/** Private slash command, buttons and modals. The provider receives only a plain, authenticated command. */
async function handleSupport(interaction, handle) {
    if (interaction.commandName !== 'support' && !interaction.customId?.startsWith('support:')) return false;
    if (!state.isReady && !handle) return false;
    if (interaction.user?.bot || interaction.guildId !== process.env.DISCORD_GUILD_ID) return true;
    let deferred = false;
    try {
        handle ||= provider();
        if (!handle) {
            await interaction.reply({ ...hidden, content: unavailable });
            return true;
        }
        const [, action = 'list', ticketId, page] = (interaction.customId || '').split(':');
        if (action === 'new' || action === 'reply') {
            await interaction.showModal(modal(action === 'reply' ? ticketId : null));
            return true;
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        deferred = true;
        const offset = /^\d{1,6}$/.test(page) ? Number(page) : 0;
        const input = { action, userId: interaction.user.id, ticketId };
        if (action === 'submit') {
            input.action = ticketId === 'new' ? 'create' : 'reply';
            input.messageId = interaction.id;
            input.text = interaction.fields.getTextInputValue('body');
            if (input.action === 'create') input.category = interaction.fields.getTextInputValue('category').trim().toLowerCase();
        }
        const result = await handle(input);
        const view = action === 'list' ? overview(result.tickets, offset) : ticketView(result, offset);
        await interaction.editReply({ ...view, allowedMentions: { parse: [] } });
    } catch (error) {
        const content = [400, 409, 429].includes(error.status) ? error.message : unavailable;
        try {
            if (deferred) await interaction.editReply({ content, components: [], allowedMentions: { parse: [] } });
            else await interaction.reply({ ...hidden, content });
        } catch { /* Expired interaction. Never log ticket text or a payload. */ }
    }
    return true;
}

module.exports = { commands, handleSupport, refreshSupportCommands, sendSupportSignal, isRestricted, notice };
