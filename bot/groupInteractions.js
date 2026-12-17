const { MessageFlags } = require('discord.js');
const { client, state } = require('./client');
const { getTimezone } = require('../utils/timezone');

const row = (components) => ({ type: 1, components });
const button = (prefix, [action, label, style], id = '') => ({
    type: 2,
    style,
    label,
    custom_id: prefix + action + ':' + id
});
const select = (custom_id, placeholder, options) => row([{ type: 3, custom_id, placeholder, options }]);
const choice = (label, value) => ({ label: label.slice(0, 100), value: String(value) });

function menus(prefix, action, items) {
    const rows = [];
    for (let i = 0; i < Math.min(items.length, 100); i += 25) {
        rows.push(
            select(
                prefix + action + ':' + i,
                'Auswählen · ' + (i + 1) + '–' + Math.min(i + 25, items.length),
                items.slice(i, i + 25)
            )
        );
    }
    return rows;
}

function reply(result, plugin) {
    const prefix = 'group:' + plugin + ':';
    const components = [];
    if (result.buttons?.length) components.push(row(result.buttons.map((b) => button(prefix, b, result.id))));
    if (result.join)
        components.push(
            ...menus(
                prefix,
                'chooseJoin',
                result.join.map((g) => choice(g.label, g.id))
            )
        );
    if (result.options) {
        result.options.slice(0, 3).forEach((opt, i) =>
            components.push(
                select(
                    prefix + 'choice:' + result.id + ':' + i,
                    opt.name,
                    opt.choices.map((v) => choice(v, v))
                )
            )
        );
        components.push(
            select(
                prefix + 'capacity:' + result.id,
                'Anzahl der Plätze',
                Array.from({ length: 24 }, (_, i) => choice(String(i + 2), i + 2))
            )
        );
    }
    return { content: (result.text || String(result)).slice(0, 2000), components, allowedMentions: { parse: [] } };
}

function announcement(group) {
    const prefix = 'group:' + group.plugin + ':';
    const components = [];
    if (group.panel) {
        components.push(
            ...menus(
                prefix,
                'preset',
                group.panel.map((name, i) => choice(name, i))
            )
        );
        components.push(
            row([
                button(prefix, ['role', 'Rolle holen', 3]),
                button(prefix, ['unrole', 'Rolle abgeben', 2]),
                button(prefix, ['editTags', 'Gamertags', 2])
            ])
        );
    } else {
        const buttons = [
            ['join', group.scheduled ? 'Voranmelden' : 'Dabei', 3],
            ['leave', 'Verlassen', 2],
            ['extend', '+1 Std.', 2],
            ['close', 'Beenden', 4]
        ];
        if (group.report) buttons.push(['report', 'Melden', 2]);
        components.push(row(buttons.map((b) => button(prefix, b, group.id))));
    }
    const embed = { description: group.text, color: group.spotlight ? 0xf1c40f : group.color };
    if (group.shop) {
        embed.title = 'Zum Spiel';
        embed.url = group.shop;
    }
    return { content: null, embeds: [embed], components, allowedMentions: { parse: [] } };
}

function controls(group, voice) {
    const prefix = 'group:' + group.plugin + ':';
    const buttons = [
        ['extend30', '+30 Min.', 2],
        ['extend', '+1 Std.', 2],
        ['spotlight', 'Spotlight', 1],
        voice ? ['endVoice', 'Sprachraum schließen', 2] : ['voice', 'Sprachraum öffnen', 3],
        ['close', 'Beenden', 4]
    ];
    const components = [row(buttons.map((b) => button(prefix, b, group.id)))];
    const guests = group.members.filter((id) => id !== group.host);
    for (let i = 0; i < guests.length; i += 25) {
        components.push(
            select(
                prefix + 'kick:' + group.id + ':' + i,
                'Mitglied entfernen · nur Spielleitung',
                guests.slice(i, i + 25).map((id) => choice(group.names?.[id] || id, id))
            )
        );
    }
    const occupants = voice?.members ? [...voice.members.values()].map((m) => m.displayName) : [];
    return {
        content: [
            '**' + group.game + '** · Leitung <@' + group.host + '>',
            voice ? 'Sprachraum <#' + voice.id + '> · ' + (occupants.join(', ') || 'leer') : 'Kein Sprachraum',
            group.ai
                ? 'Fun-KI aktiv. Bei Erwähnung oder konfiguriertem Zufall können Nachrichten dieses Kanals an den KI-Anbieter gehen.'
                : ''
        ]
            .filter(Boolean)
            .join('\n')
            .slice(0, 2000),
        components,
        allowedMentions: { parse: [] }
    };
}

async function handle(interaction, providers, sync) {
    if (!state.isReady || (interaction.guildId && interaction.guildId !== process.env.DISCORD_GUILD_ID)) return false;
    const autocomplete = interaction.isAutocomplete?.();
    const slash = autocomplete || interaction.isChatInputCommand?.();
    const [prefix, plugin, action, id, target] = (interaction.customId || '').split(':');
    if (!slash && prefix !== 'group') return false;
    const direct = !interaction.guildId;
    if (direct && (slash || !['join', 'up', 'down'].includes(action))) return false;
    try {
        const provider = providers().find((p) =>
            slash ? p.commands.some((c) => c.name === interaction.commandName) : p.id === plugin
        );
        if (!provider) return false;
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
        if (action === 'editTags') {
            await interaction.showModal({
                title: 'Gamertags bearbeiten',
                custom_id: 'group:' + provider.id + ':tags',
                components: ['Steam', 'Epic Games', 'Battle.net', 'Riot Games', 'Xbox'].map((label, i) =>
                    row([{ type: 4, custom_id: 'tag' + i, label, style: 1, max_length: 30, required: false }])
                )
            });
            return true;
        }
        if (command === 'report') {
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
        const options = {};
        if (slash) {
            for (const opt of interaction.options.data) {
                if (opt.type === 1) {
                    options.sub = opt.name;
                    for (const sub of opt.options || []) options[sub.name] = sub.value;
                } else options[opt.name] = opt.value;
            }
        }
        const member = direct
            ? await client.guilds.cache.get(process.env.DISCORD_GUILD_ID).members.fetch(interaction.user.id)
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
            input.command = 'gamertag';
            options.tags = ['Steam', 'Epic Games', 'Battle.net', 'Riot Games', 'Xbox']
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
                command === 'setup' || result.reset
                    ? await require('./groupSetup').configure(
                          interaction.guild,
                          provider,
                          result.settings,
                          result.reset
                      )
                    : result.settings;
            await require('../plugin-sdk').pluginHost().saveSettings(provider.id, patch);
            await require('../utils/eventUtils').addAuditLog(
                'plugin.settings',
                userId,
                'Spielesuche über Discord konfiguriert',
                provider.id
            );
            result = result.reset ? 'Spielesuche zurückgesetzt.' : 'Einstellungen gespeichert.';
        }
        await interaction.editReply(reply(result, provider.id));
        void sync(result.refresh ? provider.id : undefined);
    } catch (error) {
        if (!interaction.deferred) return false;
        await interaction.editReply(error.status ? error.message : 'Spielesuche fehlgeschlagen.').catch(() => {});
    }
    return true;
}
module.exports = { handle, reply, announcement, controls };
