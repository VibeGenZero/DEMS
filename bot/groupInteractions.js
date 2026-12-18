const { MessageFlags, escapeMarkdown } = require('discord.js');
const { state } = require('./client');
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

function gameMenus(prefix, names) {
    const choices = names.slice(0, 100).map((name, i) => choice(name, i))
        .sort((a, b) => a.label.localeCompare(b.label, 'de'));
    const split = choices.findIndex(item => item.label.localeCompare('N', 'de') >= 0);
    const first = split < 0 ? choices : choices.slice(0, split);
    const second = choices.slice(first.length);
    // Discord allows four menus plus the action row. Fall back to even pages
    // when the two alphabetical ranges would require a fifth menu.
    const ranges = Math.ceil(first.length / 25) + Math.ceil(second.length / 25) <= 4
        ? [['A–M', first], ['N–Z', second]] : [['', choices]];
    const rows = [];
    for (const [range, items] of ranges) {
        for (let i = 0; i < items.length; i += 25) {
            const page = items.slice(i, i + 25);
            const label = items.length <= 25 ? range : page[0].label.slice(0, 25) + ' – ' + page.at(-1).label.slice(0, 25);
            rows.push(select(prefix + 'preset:' + rows.length, 'Spiel auswählen … (' + label + ')', page));
        }
    }
    return rows;
}

function interfaceEmbed(group) {
    return {
        title: 'Spielersuche – Interface',
        color: 0xf1c40f,
        description: 'Finde Mitspieler für deine nächste Runde oder verwalte dein Spielprofil.',
        fields: [
            { name: 'Wie funktioniert es?', value: [
                '1. Wähle unten ein Spiel aus.',
                '2. Prüfe Modus und Spielerzahl in der Vorschau.',
                '3. Bestätige deine Suche. Sie erscheint in ' + (group.board ? '<#' + group.board + '>' : 'der Übersicht') + '.'
            ].join('\n') },
            { name: 'Weitere Optionen', value: [
                '`/spielersuche` · Suche selbst gestalten',
                '`/spielersuche-planen` · Runde mit Voranmeldung planen',
                '`/profil` · Profil und Sichtbarkeit verwalten'
            ].join('\n') },
            { name: 'Aktive Runden', value: String(group.activeCount || 0), inline: true },
            { name: 'Geplant', value: String(group.plannedCount || 0), inline: true },
            { name: 'Private Räume', value: group.privateRooms ? 'Aktiviert' : 'Aus', inline: true }
        ],
        footer: { text: 'Alle Funktionen sind kostenlos · /account' }
    };
}

function roundEmbed(group) {
    const full = group.members.length >= group.size;
    const game = escapeMarkdown(group.game);
    const fields = [
        { name: 'Spiel', value: game },
        { name: 'Plattform', value: escapeMarkdown(group.platform || 'Offen'), inline: true },
        { name: 'Ersteller', value: '<@' + group.host + '>', inline: true },
        { name: 'Status', value: full ? 'Voll' : group.scheduled ? 'Voranmeldung' : 'Offen', inline: true }
    ];
    const stamp = time => '<t:' + Math.floor(Date.parse(time) / 1000) + ':f>';
    if (group.start && group.end) fields.push({ name: 'Spielzeit', value: stamp(group.start) + ' – ' + stamp(group.end) });
    const comments = [];
    for (const part of (group.note || '').split(' · ')) {
        const option = /^(Modus|Erfahrung|Ziel|Rolle|Klasse|Schwierigkeit|Aktivitaet|Teamgroesse|Schiffstyp): (.+)$/i.exec(part);
        if (option && fields.length < 8) fields.push({ name: option[1], value: escapeMarkdown(option[2]), inline: true });
        else if (part) comments.push(part);
    }
    // Even 50 mentions must fit within Discord's per-field limit.
    const heading = 'Teilnehmer (' + group.members.length + ' / ' + group.size + ')';
    for (let i = 0; i < group.members.length; i += 30) {
        const value = group.members.slice(i, i + 30).map(id => '<@' + id + '>').join(' ');
        fields.push({ name: i ? 'Weitere Teilnehmer' : heading, value });
    }
    if (comments.length) fields.push({ name: 'Kommentar', value: escapeMarkdown(comments.join(' · ')) });
    const tags = group.members.filter(id => group.tags?.[id]).map(id => '<@' + id + '> · ' + escapeMarkdown(group.tags[id]));
    if (tags.length) fields.push({ name: 'Gamertags', value: tags.join('\n').slice(0, 1024) });
    if (group.shop) fields.push({ name: 'Shoplink', value: '[Zum Shop](<' + new URL(group.shop).href + '>)' });
    const title = group.scheduled ? 'Geplante Runde' : 'Spielersuche';
    return {
        title: (group.spotlight ? 'Spotlight · ' : '') + title + ' – ' + game,
        color: group.spotlight ? 0xf1c40f : group.scheduled ? 0x5865f2 : group.color ?? 0x1abc9c,
        fields,
        footer: group.stats ? { text: 'Spielleitung · ' + group.stats.hosted + ' Suchen · ' + group.stats.joined + ' Teilnahmen' } : undefined
    };
}

function announcement(group) {
    const prefix = 'group:' + group.plugin + ':';
    const components = [];
    let embed;
    if (group.panel) {
        components.push(...gameMenus(prefix, group.panel));
        const actions = group.role ? [['role', 'Rolle erhalten', 1], ['unrole', 'Rolle abgeben', 2]] : [];
        actions.push(['editTags', 'Gamertag bearbeiten', 2]);
        components.push(row(actions.map(item => button(prefix, item))));
        embed = interfaceEmbed(group);
    } else {
        const full = group.members.length >= group.size;
        const buttons = [
            ['join', full ? 'Runde voll' : group.scheduled ? 'Voranmelden' : 'Ich bin dabei', 3],
            ['leave', 'Verlassen', 2],
            ['extend', '+1 Std.', 2],
            ['close', 'Beenden', 4]
        ];
        if (group.report) buttons.push(['report', 'Melden', 2]);
        components.push(row(buttons.map(b => button(prefix, b, group.id))));
        if (full) components[0].components[0].disabled = true;
        embed = group.game ? roundEmbed(group) : { description: group.text, color: group.spotlight ? 0xf1c40f : group.color };
    }
    return { content: null, embeds: [embed], components, allowedMentions: { parse: [] } };
}

function endedAnnouncement(saved) {
    const payload = JSON.parse(saved.signature);
    const embed = payload.embeds[0];
    embed.title = 'Spielersuche beendet';
    embed.color = 0x979c9f;
    delete embed.footer;
    embed.fields = embed.fields.filter(field => field.name !== 'Gamertags');
    const status = embed.fields.find(field => field.name === 'Status');
    status.value = Date.parse(saved.roundEnd) <= Date.now() ? 'Abgelaufen' : 'Vorzeitig beendet';
    payload.components[0].components = payload.components[0].components
        .filter(item => /:(join|leave|close):/.test(item.custom_id))
        .map(item => ({ ...item, disabled: true }));
    return payload;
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
        await interaction.editReply(reply(result, provider.id));
        void sync(result.refresh ? provider.id : undefined);
    } catch (error) {
        if (!interaction.deferred) return false;
        const message = [50001, 50013].includes(error.code)
            ? 'Discord verweigert dem Bot den Zugriff. Prüfe in DEMS unter System → Übersicht die Discord-Rechte für die Spielesuche.'
            : error.status ? error.message : 'Spielesuche fehlgeschlagen.';
        await interaction.editReply(message).catch(() => {});
    }
    return true;
}
module.exports = { handle, reply, announcement, endedAnnouncement, controls };
