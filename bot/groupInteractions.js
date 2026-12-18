const { MessageFlags } = require('discord.js');
const { state } = require('./client');
const { getTimezone } = require('../utils/timezone');
const { reply, preview, published } = require('./groupViews');
const { groupMessage } = require('../plugin-sdk/discord');

const row = (components) => ({ type: 1, components });
const field = (custom_id, label, { style = 1, max = 100, required = false, value, placeholder } = {}) =>
    row([{ type: 4, custom_id, label, style, max_length: max, required,
        ...(value ? { value: String(value).slice(0, max) } : {}), ...(placeholder ? { placeholder } : {}) }]);

// Buttons that open a form; the submit comes back with the action named here.
const MODALS = {
    customGame: () => ({ title: 'Eigenes Spiel', action: 'customSave', fields: [
        field('game', 'Spiel', { max: 60, required: true }),
        field('platform', 'Plattform', { max: 50, placeholder: 'z. B. PC' }),
        field('size', 'Plätze inklusive dir (2–50)', { max: 2, value: '4' }),
        field('note', 'Hinweis', { style: 2, max: 200 })
    ] }),
    details: (values = {}) => ({ title: 'Details der Runde', action: 'detailsSave', fields: [
        field('platform', 'Plattform', { max: 50, value: values.platform }),
        field('note', 'Hinweis', { style: 2, max: 200, value: values.note }),
        field('shop', 'Shoplink (https://…)', { max: 400, value: values.shop }),
        field('start', 'Startzeit: 20:00, +2h oder Datum · leer für sofort', { max: 40, value: values.start })
    ] }),
    report: () => ({ title: 'Runde melden', action: 'reportSave', fields: [
        field('reason', 'Was ist los?', { style: 2, max: 1000, required: true })
    ] })
};
// Actions a DM may send: the invite, old rating buttons and the rating menus.
const DIRECT = ['join', 'up', 'down', 'rateUp', 'rateDown'];
const RATING = ['rateUp', 'rateDown'];
const SUBMITTED = { customSave: ['game', 'platform', 'size', 'note'], detailsSave: ['platform', 'note', 'shop', 'start'] };
// The form opens at once; a slow prefill only costs the prefilled values.
const PREFILL_MS = 1500;
// Same platforms as the five gamertag fields on the web page (a modal holds at most five inputs).
const TAG_PLATFORMS = ['Steam', 'Epic Games', 'Battle.net', 'Riot Games', 'Xbox'];

async function showTags(interaction, plugin) {
    await interaction.showModal({
        title: 'Gamertags bearbeiten',
        custom_id: 'group:' + plugin + ':tags',
        components: TAG_PLATFORMS.map((label, i) =>
            row([{ type: 4, custom_id: 'tag' + i, label, style: 1, max_length: 30, required: false }])
        )
    });
    return true;
}

async function showForm(interaction, plugin, action, id, values) {
    const form = MODALS[action](values);
    await interaction.showModal({ title: form.title, custom_id: 'group:' + plugin + ':' + form.action + ':' + (id || ''), components: form.fields });
    return true;
}

/**
 * Handle a group interaction: slash commands, buttons, menus and form submits.
 * Menus inside an ephemeral message update that message; everything else
 * answers privately with a new message.
 *
 * @param {Object} interaction -> discord.js interaction.
 * @param {Function} providers -> Enabled group providers.
 * @param {Function} sync -> Starts a group reconciliation.
 * @param {Function} joinedRoom -> Room id for a member who just joined.
 * @param {Function} [postedLink] -> Jump link to a round's post after publishing.
 * @returns {Promise<boolean>} -> True when handled.
 */
async function handle(interaction, providers, sync, joinedRoom, postedLink) {
    if (!state.isReady || (interaction.guildId && interaction.guildId !== process.env.DISCORD_GUILD_ID)) return false;
    const autocomplete = interaction.isAutocomplete?.();
    const slash = autocomplete || interaction.isChatInputCommand?.();
    const [prefix, plugin, action, id, target] = (interaction.customId || '').split(':');
    if (!slash && prefix !== 'group') return false;
    const direct = !interaction.guildId;
    if (direct && (slash || !DIRECT.includes(action))) return false;
    const provider = providers().find((p) =>
        slash ? p.commands.some((c) => c.name === interaction.commandName) : p.id === plugin
    );
    if (!provider) return false;
    try {
        const command = slash ? interaction.commandName : undefined;
        if (autocomplete) {
            const names = await provider.provide({
                action: 'autocomplete',
                userId: interaction.user.id,
                value: interaction.options.getFocused()
            });
            await interaction.respond(names.map((name) => ({ name, value: name })));
            return true;
        }
        if (action === 'editTags') return showTags(interaction, provider.id);
        if (action === 'customGame' || action === 'report') return showForm(interaction, provider.id, action, id);
        if (action === 'details') {
            let timer;
            const values = await Promise.race([
                provider.provide({ action: 'detailsForm', id, userId: interaction.user.id }),
                new Promise(resolve => { timer = setTimeout(resolve, PREFILL_MS, {}); })
            ]).catch(() => ({})).finally(() => clearTimeout(timer));
            return showForm(interaction, provider.id, action, id, values);
        }
        const options = {};
        if (slash) {
            for (const opt of interaction.options.data) {
                if (opt.type === 2) {
                    options.group = opt.name;
                    for (const sub of opt.options || []) {
                        options.sub = sub.name;
                        for (const item of sub.options || []) options[item.name] = item.value;
                    }
                } else if (opt.type === 1) {
                    options.sub = opt.name;
                    for (const sub of opt.options || []) options[sub.name] = sub.value;
                } else options[opt.name] = opt.value;
            }
        }
        if (command === 'spielprofil' && options.sub === 'gamertags') return showTags(interaction, provider.id);
        if (command === 'spielersuche' && options.sub === 'melden') {
            await interaction.showModal({
                title: 'Fehler oder Wunsch melden',
                custom_id: 'group:' + provider.id + ':feedback',
                components: ['Typ', 'Beschreibung'].map((label, i) =>
                    row([
                        {
                            type: 4,
                            custom_id: 'field' + i,
                            label,
                            style: i + 1,
                            max_length: i ? 1800 : 50,
                            required: true
                        }
                    ])
                )
            });
            return true;
        }
        // Menus in a private answer or a rating DM change their own message.
        if (interaction.message?.flags?.has?.(MessageFlags.Ephemeral) || (direct && RATING.includes(action))) await interaction.deferUpdate();
        else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const member = direct
            ? await state.client.guilds.cache.get(process.env.DISCORD_GUILD_ID).members.fetch(interaction.user.id)
            : interaction.member;
        const admin = !direct && (await require('./adminCommands').hasAdminRole(interaction));
        const roles = member.roles;
        const userId = interaction.user.id;
        const input = {
            command,
            action,
            id,
            target,
            options,
            value: interaction.values?.[0],
            values: interaction.values || [],
            admin,
            userId,
            roles: Array.isArray(roles) ? roles : [...roles.cache.keys()],
            name: member.displayName || interaction.user.username,
            timezone: getTimezone()
        };
        if (action === 'tags') {
            options.tags = TAG_PLATFORMS
                .map((label, i) => {
                    const value = interaction.fields.getTextInputValue('tag' + i).trim();
                    return value ? label + ': ' + value : '';
                })
                .filter(Boolean)
                .join(' · ');
        }
        if (action === 'feedback') {
            input.kind = interaction.fields.getTextInputValue('field0');
            input.reason = interaction.fields.getTextInputValue('field1');
        }
        if (action === 'reportSave') input.reason = interaction.fields.getTextInputValue('reason');
        if (SUBMITTED[action]) input.fields = Object.fromEntries(SUBMITTED[action].map(key => [key, interaction.fields.getTextInputValue(key) || '']));
        let result = await provider.provide(input);
        if (result.settings) {
            if (!admin) throw new Error('Admin required');
            const patch =
                result.setup || result.reset
                    ? await require('./groupSetup').configure(
                          interaction.guild,
                          provider,
                          result.settings,
                          result.reset
                      )
                    : result.settings;
            const host = require('../plugin-sdk').pluginHost();
            if (result.reset) await host.resetGroupSettings(provider.id);
            else await host.saveSettings(provider.id, patch);
            await require('../utils/eventUtils').addAuditLog(
                'plugin.settings',
                userId,
                'Spielersuche über Discord konfiguriert',
                provider.id
            );
            result = result.reset ? 'Spielersuche zurückgesetzt und deaktiviert. Richte sie unter System → Plugins neu ein.' : 'Einstellungen gespeichert.';
        }
        // joinedRoom and postedLink reconcile on their own; a preview changes nothing yet.
        const needsSync = !result.roomFor && !result.preview && !result.rating && !(result.published && postedLink);
        let payload;
        if (result.rating) payload = groupMessage(provider.id, result.text, null, { kind: 'rating', ...result.rating });
        else if (result.preview) payload = preview(result, provider.id);
        else if (result.published) {
            const url = postedLink ? await postedLink(provider.id, result.published).catch(() => null) : null;
            payload = published(result, url, provider.id);
        } else {
            if (result.roomFor) {
                const room = await joinedRoom(provider.id, result.roomFor, userId).catch(() => null);
                result = result.text + (room ? ' Zum Rundenchat → <#' + room + '>' : ' Der Rundenchat ist gerade nicht erreichbar.');
            }
            payload = reply(result, provider.id);
        }
        await interaction.editReply(payload);
        if (needsSync) void sync(result.refresh ? provider.id : undefined);
    } catch (error) {
        if (!interaction.deferred) return false;
        const message = [50001, 50013].includes(error.code)
            ? 'Discord verweigert dem Bot den Zugriff. Prüfe in DEMS unter System → Übersicht die Discord-Rechte für die Spielersuche.'
            : error.status ? error.message : 'Spielersuche fehlgeschlagen.';
        await interaction.editReply(reply(message, provider.id)).catch(() => {});
    }
    return true;
}
module.exports = { handle };
