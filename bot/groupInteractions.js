const { MessageFlags } = require('discord.js');
const { state } = require('./client');
const { getTimezone } = require('../utils/timezone');
const { reply } = require('./groupViews');

const row = (components) => ({ type: 1, components });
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

async function handle(interaction, providers, sync, joinedRoom) {
    if (!state.isReady || (interaction.guildId && interaction.guildId !== process.env.DISCORD_GUILD_ID)) return false;
    const autocomplete = interaction.isAutocomplete?.();
    const slash = autocomplete || interaction.isChatInputCommand?.();
    const [prefix, plugin, action, id, target] = (interaction.customId || '').split(':');
    if (!slash && prefix !== 'group') return false;
    const direct = !interaction.guildId;
    if (direct && (slash || !['join', 'up', 'down'].includes(action))) return false;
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
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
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
                'Spielesuche über Discord konfiguriert',
                provider.id
            );
            result = result.reset ? 'Spielesuche zurückgesetzt und deaktiviert. Richte sie unter System → Plugins neu ein.' : 'Einstellungen gespeichert.';
        }
        const needsSync = !result.roomFor;
        if (result.roomFor) {
            const room = await joinedRoom(provider.id, result.roomFor, userId).catch(() => null);
            result = result.text + (room ? ' Zum Rundenchat → <#' + room + '>' : ' Der Rundenchat ist gerade nicht erreichbar.');
        }
        await interaction.editReply(reply(result, provider.id));
        if (needsSync) void sync(result.refresh ? provider.id : undefined);
    } catch (error) {
        if (!interaction.deferred) return false;
        const message = [50001, 50013].includes(error.code)
            ? 'Discord verweigert dem Bot den Zugriff. Prüfe in DEMS unter System → Übersicht die Discord-Rechte für die Spielesuche.'
            : error.status ? error.message : 'Spielesuche fehlgeschlagen.';
        await interaction.editReply(reply(message, provider.id)).catch(() => {});
    }
    return true;
}
module.exports = { handle };
