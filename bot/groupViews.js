/**
 * Components V2 messages of the group search (Spielersuche): public post,
 * closed post, interface panel, room controls, reminder, closing note and
 * ephemeral replies. Pure: the payloads are plain JSON built from the
 * provider's plain data, no client, no database.
 */
const { MessageFlags, escapeMarkdown } = require('discord.js');
const { DEMS_ACCENT, MESSAGE_TEXT_MAX, fitText } = require('./layout');

const GOLD = 0xf1c40f;
const BLURPLE = 0x5865f2;
const GREY = 0x979c9f;
const TEAL = 0x1abc9c;

const text = content => ({ type: 10, content: content || '…' });
const separator = () => ({ type: 14, divider: true, spacing: 1 });
const row = components => ({ type: 1, components });
const container = (accent, components) => ({ type: 17, accent_color: accent, components: components.filter(Boolean) });
const button = (prefix, [action, label, style, disabled = false], id = '') => ({
    type: 2,
    style,
    disabled,
    label,
    custom_id: prefix + action + ':' + id
});
const link = (label, url) => ({ type: 2, style: 5, label, url });
const select = (custom_id, placeholder, options, extra = {}) => row([{ type: 3, custom_id, placeholder, options, ...extra }]);
const choice = (label, value) => ({ label: String(label).slice(0, 100), value: String(value) });
const stamp = (time, format = 't') => '<t:' + Math.floor(Date.parse(time) / 1000) + ':' + format + '>';
const prefixOf = plugin => 'group:' + plugin + ':';
const v2 = (components, allowedMentions = { parse: [] }) => ({ flags: MessageFlags.IsComponentsV2, components, allowedMentions });
const used = parts => parts.reduce((sum, part) => sum + part.length, 0);

/** Join menus of up to 100 items, 25 per menu. */
function menus(prefix, action, items) {
    const rows = [];
    for (let i = 0; i < Math.min(items.length, 100); i += 25) {
        rows.push(select(prefix + action + ':' + i, 'Auswählen · ' + (i + 1) + '–' + Math.min(i + 25, items.length), items.slice(i, i + 25)));
    }
    return rows;
}

/** Alphabetical game menus A–M and N–Z; even pages when that would need a fifth menu. */
function gameMenus(prefix, names) {
    const choices = names.slice(0, 100).map((name, i) => choice(name, i))
        .sort((a, b) => a.label.localeCompare(b.label, 'de'));
    const split = choices.findIndex(item => item.label.localeCompare('N', 'de') >= 0);
    const first = split < 0 ? choices : choices.slice(0, split);
    const second = choices.slice(first.length);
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

/** Free seats when the provider sent no label (older providers). */
function vacancyOf(group) {
    if (group.vacancy) return group.vacancy;
    const free = group.size - group.members.length;
    return free <= 0 ? 'Voll' : free + (free === 1 ? ' Platz frei' : ' Plätze frei');
}

/** Title block: small header, game, subtitle; the host avatar as thumbnail when there is one. */
function heading(header, title, subtitle, avatar) {
    const block = text('-# ' + header + '\n### ' + title + (subtitle ? '\n' + subtitle : ''));
    if (!avatar) return block;
    return { type: 9, components: [block], accessory: { type: 11, media: { url: avatar }, description: 'Spielleitung' } };
}

/** Reserve the roster and a possible role ping first. Never send a truncated shop URL. */
function addDetails(lines, title, round) {
    const titleText = title.type === 9 ? title.components[0].content : title.content;
    let room = MESSAGE_TEXT_MAX - 60 - used([titleText, ...lines]);
    const facts = (round.facts || []).map(f => '**' + escapeMarkdown(f.name) + '** ' + escapeMarkdown(f.value)).join(' · ');
    const details = fitText(facts, room);
    if (details) lines.push(details);
    room -= details.length;
    let note = round.comment ? fitText('**Hinweis** ' + escapeMarkdown(round.comment), room) : '';
    // Percent encoding can turn a valid 400-character input into several thousand characters.
    const url = round.shop && URL.parse(round.shop);
    if (url?.protocol === 'https:' && !url.username && !url.password) {
        const shop = (note ? ' · ' : '') + '[Zum Shop](<' + url.href + '>)';
        if (note.length + shop.length <= room) note += shop;
    }
    if (note) lines.push(note);
    return room - note.length;
}

/**
 * Public post of one round.
 *
 * @param {Object} group -> Provider post (plain data) plus `plugin`.
 * @returns {{ flags: number, components: Array, allowedMentions: Object }}
 */
function post(group) {
    const prefix = prefixOf(group.plugin);
    const members = group.members || [];
    const full = members.length >= group.size;
    const actions = row([
        button(prefix, ['join', full ? 'Runde voll' : group.scheduled ? 'Voranmelden' : 'Ich bin dabei', 3, full], group.id),
        button(prefix, ['leave', group.scheduled ? 'Abmelden' : 'Verlassen', 2], group.id),
        ...(group.game ? [button(prefix, ['manage', 'Verwalten', 2], group.id)] : []),
        ...(group.report ? [button(prefix, ['report', 'Melden', 2], group.id)] : [])
    ]);
    if (!group.game) {
        return v2([container(group.spotlight ? GOLD : group.color ?? TEAL, [text(fitText(group.text, MESSAGE_TEXT_MAX - 100)), actions])]);
    }
    const header = 'Spielersuche · ' + [group.spotlight && 'Spotlight', group.scheduled ? 'Geplant' : 'Läuft'].filter(Boolean).join(' · ');
    const when = group.scheduled
        ? 'Start ' + stamp(group.start, 'f') + ' (' + stamp(group.start, 'R') + ')'
        : group.end ? 'läuft bis ' + stamp(group.end) + ' (' + stamp(group.end, 'R') + ')' : '';
    const roster = [group.host, ...members.filter(id => id !== group.host)].filter(Boolean);
    const lines = [
        '**' + vacancyOf(group) + '**' + (when ? ' · ' + when : ''),
        '**Spielleitung** <@' + group.host + '>' + (group.stats ? ' · ' + group.stats.hosted + ' Runden geleitet' : '') +
            '\n**Dabei (' + members.length + '/' + group.size + ')** ' + roster.map(id => '<@' + id + '>').join(', ')
    ];
    const title = heading(header, escapeMarkdown(group.game), escapeMarkdown(group.subtitle || group.platform || ''), group.hostAvatar);
    const room = addDetails(lines, title, group);
    const tags = roster.filter(id => group.tags?.[id]).map(id => '<@' + id + '> · ' + escapeMarkdown(group.tags[id]));
    const tagBlock = tags.length ? fitText('-# Gamertags\n' + tags.join('\n'), room) : '';
    const accent = group.spotlight ? GOLD : group.scheduled ? BLURPLE : group.color ?? TEAL;
    return v2([container(accent, [title, separator(), ...lines.map(text), tagBlock && text(tagBlock), actions])]);
}

/**
 * Grey post of a closed round, built from the summary stored when it was published.
 *
 * @param {{ summary?: Object, roundEnd?: string }} saved -> discordGroups record.
 * @returns {{ flags: number, components: Array, allowedMentions: Object }}
 */
function endedPost(saved) {
    const expired = Date.parse(saved.roundEnd) <= Date.now();
    const reason = expired ? 'Abgelaufen' : 'Vorzeitig beendet';
    const summary = saved.summary;
    if (!summary) return v2([container(GREY, [text('### Spielersuche beendet\n' + reason)])]);
    const end = new Date(Math.min(Date.now(), Date.parse(saved.roundEnd) || Date.now())).toISOString();
    const details = [reason, summary.count + ' Spieler', summary.start ? stamp(summary.start) + '–' + stamp(end) : ''].filter(Boolean).join(' · ');
    return v2([container(GREY, [
        text('-# Spielersuche · Beendet\n### ' + escapeMarkdown(summary.game) + ' · beendet' + (summary.subtitle ? '\n' + escapeMarkdown(summary.subtitle) : '')),
        separator(),
        text(details)
    ])]);
}

/**
 * Interface panel: how-to, counters, game menus and personal buttons.
 *
 * @param {Object} group -> Provider panel post plus `plugin`.
 * @returns {{ flags: number, components: Array, allowedMentions: Object }}
 */
function panel(group) {
    const prefix = prefixOf(group.plugin);
    const buttons = [['customGame', 'Eigenes Spiel', 1], ['editTags', 'Gamertags', 2]];
    if (group.role) buttons.push(['role', 'Rolle erhalten', 2], ['unrole', 'Rolle abgeben', 2]);
    const target = group.board ? '<#' + group.board + '>' : 'der Übersicht';
    return v2([container(DEMS_ACCENT, [
        text('## Spielersuche\nFinde Mitspieler für deine nächste Runde.'),
        text('**' + (group.activeCount || 0) + '** aktiv · **' + (group.plannedCount || 0) + '** geplant' +
            (group.privateRooms ? ' · private Räume an' : '')),
        separator(),
        text('**So geht’s**\n1. Wähle unten ein Spiel aus.\n2. Prüfe Modus, Plätze, Start und Dauer in der Vorschau.\n3. Veröffentliche die Runde. Sie erscheint in ' + target + '.'),
        ...gameMenus(prefix, group.panel || []),
        row(buttons.map(item => button(prefix, item))),
        text('-# Weitere Befehle: `/spielersuche`, `/runde verwalten`, `/spielprofil` · Alle Funktionen kostenlos.')
    ])]);
}

/**
 * Control message in the private room chat.
 *
 * @param {Object} group -> Provider post plus `plugin`.
 * @param {Object|null} voice -> The voice channel, or null without one.
 * @returns {{ flags: number, components: Array, allowedMentions: Object }}
 */
function controls(group, voice) {
    const prefix = prefixOf(group.plugin);
    const occupants = Array.from(voice?.members?.values() || [], m => escapeMarkdown(m.displayName));
    const buttons = [];
    if (voice) buttons.push(link('Zum Sprachraum', 'https://discord.com/channels/' + process.env.DISCORD_GUILD_ID + '/' + voice.id));
    buttons.push(button(prefix, ['manage', 'Runde verwalten', 2], group.id));
    const members = group.members || [];
    return v2([container(BLURPLE, [
        text('-# Privater Rundenchat\n### ' + escapeMarkdown(group.game || 'Runde')),
        text('Läuft bis ' + stamp(group.end) + ' (' + stamp(group.end, 'R') + ') · ' + members.length + ' von ' + group.size + ' Plätzen' +
            (group.spotlight ? ' · Spotlight aktiv' : '')),
        text('**Spielleitung** <@' + group.host + '>\n**Sprachraum** ' +
            (voice ? '<#' + voice.id + '> · ' + fitText(occupants.join(', ') || 'leer', 1400) : 'kein Sprachraum')),
        group.ai && text('-# Fun-KI aktiv. Bei Erwähnung oder konfiguriertem Zufall können Nachrichten dieses Kanals an den KI-Anbieter gehen.'),
        row(buttons)
    ])]);
}

/** Reminder in the room chat in the last ten minutes. */
function reminder(group) {
    return v2([container(GOLD, [
        text('**Die Runde endet in spätestens 10 Minuten** (' + stamp(group.end) + '). Möchtet ihr weiterspielen?'),
        row([button(prefixOf(group.plugin), ['manage', 'Verlängern', 1], group.id)])
    ])]);
}

/** Note in the room chat once the round has ended. */
function chatClosed(deleteAt) {
    return v2([container(GREY, [text('Die Runde ist beendet. Dieser Chat wird ' + stamp(deleteAt, 'R') + ' gelöscht.')])]);
}

/**
 * Preview of a new round: the post as it will look, then menus for the mode
 * options, seats, start and duration, and the publish buttons.
 *
 * @param {Object} result -> Provider preview (`preview: true`, `round`, `options`, `seats`, `starts`, `durations`).
 * @param {string} plugin -> Plugin id for the custom ids.
 * @returns {{ flags: number, components: Array, allowedMentions: Object }}
 */
function preview(result, plugin) {
    const prefix = prefixOf(plugin);
    const { id, round } = result;
    const when = round.scheduled ? 'Start ' + stamp(round.start, 'f') + ' (' + stamp(round.start, 'R') + ')' : 'startet sofort';
    const lines = ['**' + round.vacancy + '** · ' + when + ' · Dauer ' + round.length];
    const header = 'Vorschau · Spielersuche · ' + (round.scheduled ? 'Geplant' : 'Läuft');
    const title = heading(header, escapeMarkdown(round.game), escapeMarkdown(round.subtitle || ''), round.hostAvatar);
    addDetails(lines, title, round);
    const picked = (options, value) => options.map(item => ({ ...item, default: item.value === String(value) }));
    const seats = Array.from({ length: 24 }, (_, i) => choice(String(i + 2) + ' Plätze', i + 2));
    if (result.seats > 25) seats.push(choice(result.seats + ' Plätze', result.seats));
    return v2([
        container(round.scheduled ? BLURPLE : TEAL, [
            title,
            separator(),
            ...lines.map(text)
        ]),
        ...(result.options || []).map((option, i) =>
            select(prefix + 'choice:' + id + ':' + i, option.name + ' wählen …', picked(option.choices.map(v => choice(v, v)), option.value))),
        select(prefix + 'capacity:' + id, 'Plätze', picked(seats, result.seats)),
        select(prefix + 'startAt:' + id, 'Start', picked(result.starts.map(s => choice(s.label, s.value)), result.start)),
        select(prefix + 'length:' + id, 'Dauer', picked(result.durations.map(d => choice(d.label, d.value)), result.duration)),
        row([
            button(prefix, ['confirm', 'Veröffentlichen', 3], id),
            button(prefix, ['details', 'Details …', 2], id),
            button(prefix, ['cancel', 'Abbrechen', 2], id)
        ])
    ]);
}

/**
 * Answer after publishing: link to the post and the management menu.
 *
 * @param {{ published: string, scheduled: boolean }} result -> Provider result.
 * @param {string|null} url -> Jump link to the post, null when it is not posted yet.
 * @param {string} plugin -> Plugin id for the custom ids.
 * @returns {{ flags: number, components: Array, allowedMentions: Object }}
 */
function published(result, url, plugin) {
    const buttons = [...(url ? [link('Zum Post', url)] : []), button(prefixOf(plugin), ['manage', 'Verwalten', 2], result.published)];
    return v2([container(result.scheduled ? BLURPLE : TEAL, [
        text('### Runde veröffentlicht\n' + (result.scheduled
            ? 'Mitglieder können sich jetzt voranmelden. Zum Start erinnert der Bot alle.'
            : 'Mitglieder können jetzt beitreten.') + '\nÄndern oder beenden kannst du sie jederzeit über „Verwalten“.'),
        row(buttons)
    ])]);
}

/**
 * Ephemeral reply to an interaction: a string or the provider's result object
 * (`title`, `text`, `buttons` (one row), `rows` (several), `guests`, `join`, `options`).
 *
 * @param {string|Object} result -> Provider result.
 * @param {string} plugin -> Plugin id for the custom ids.
 * @returns {{ flags: number, components: Array, allowedMentions: Object }}
 */
function reply(result, plugin) {
    if (typeof result !== 'object' || result === null) return v2([text(fitText(String(result), 2000))]);
    const prefix = prefixOf(plugin);
    const body = [];
    if (result.title) body.push(text('### ' + escapeMarkdown(result.title)));
    if (result.text) body.push(text(fitText(result.text, 3000)));
    for (const buttons of [result.buttons, ...(result.rows || [])]) {
        if (buttons?.length) body.push(row(buttons.map(b => button(prefix, b, result.id))));
    }
    for (let i = 0; i < (result.guests || []).length; i += 25) {
        const range = result.guests.length > 25 ? ' · ' + (i + 1) + '–' + Math.min(i + 25, result.guests.length) : '';
        body.push(select(prefix + 'kick:' + result.id + ':' + i, 'Teilnehmer entfernen …' + range,
            result.guests.slice(i, i + 25).map(guest => choice(guest.name || guest.id, guest.id))));
    }
    if (result.join) body.push(...menus(prefix, 'chooseJoin', result.join.map(g => choice(g.label, g.id))));
    if (result.options) {
        result.options.slice(0, 3).forEach((opt, i) =>
            body.push(select(prefix + 'choice:' + result.id + ':' + i, opt.name, opt.choices.map(v => choice(v, v)))));
        body.push(select(prefix + 'capacity:' + result.id, 'Anzahl der Plätze', Array.from({ length: 24 }, (_, i) => choice(String(i + 2), i + 2))));
    }
    if (!body.length) body.push(text('Erledigt.'));
    return v2([container(result.accent ?? DEMS_ACCENT, body)]);
}

module.exports = { post, endedPost, panel, controls, reminder, chatClosed, preview, published, reply, text, GREY };
