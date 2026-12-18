const { durations } = require('./game');
const colors = {
    Aqua: '1ABC9C',
    Blau: '5865F2',
    Grün: '57F287',
    Rot: 'ED4245',
    Lila: '9B59B6',
    Gold: 'F1C40F',
    Pink: 'FF73FA',
    Orange: 'E67E22',
    Weiß: 'FFFFFF',
    Dunkelgrau: '2C2F33'
};
const option = (name, description, type = 3, required = false, extra = {}) => ({
    name,
    description,
    type,
    required,
    ...extra
});
const choices = (values) => values.map((value) => ({ name: value, value }));
const sub = (name, description, options = []) => ({ type: 1, name, description, options });
const group = (name, description, subs) => ({ type: 2, name, description, options: subs });
const command = (name, description, options = []) => ({ name, description, options });
const game = option('spiel', 'Spiel', 3, true, { max_length: 60, autocomplete: true });
const who = option('user', 'Mitglied', 6, true);
const title = option('name', 'Name der Vorlage', 3, true, { max_length: 32 });
const duration = option('laufzeit', 'Dauer der Suche', 3, false, { choices: choices(Object.keys(durations)) });
const platform = option('plattform', 'Plattform');
const details = [
    platform,
    option('kommentar', 'Hinweise'),
    option('shoplink', 'HTTPS-Shoplink'),
    option('max', 'Plätze inklusive dir', 4, false, { min_value: 2, max_value: 50 }),
    duration,
    option('voice', 'Sprachkanal erstellen', 5),
    option('squad', 'Stammgruppe einladen', 5)
];
const start = option('start', 'Start: 20:00, +2h oder ISO-Zeit · leer für sofort');
const manage = (item) => [
    sub('hinzufügen', 'Hinzufügen', [item]),
    sub('entfernen', 'Entfernen', [item]),
    sub('liste', 'Liste anzeigen')
];
const channel = (name, required = false) => option(name, 'Textkanal', 7, required, { channel_types: [0, 5] });
// Discord permission bit ManageGuild: hides the command from members; the server still checks admin rights.
const MANAGE_GUILD = '32';
const commands = [
    command('spielersuche', 'Mitspieler finden und Runden starten', [
        sub('starten', 'Neue Runde vorbereiten, sofort oder geplant', [game, start, ...details]),
        sub('liste', 'Offene Runden suchen und beitreten', [
            { ...game, required: false },
            platform,
            option('seite', 'Seite mit bis zu 100 Runden', 4, false, { min_value: 1 })
        ]),
        sub('wiederholen', 'Letzte Runde erneut starten', [duration]),
        group('vorlage', 'Persönliche Vorlagen', [
            sub('speichern', 'Vorlage anlegen oder ersetzen', [title, game, ...details.slice(0, 6)]),
            sub('starten', 'Vorlage starten', [title, duration]),
            sub('löschen', 'Vorlage löschen', [title]),
            sub('liste', 'Vorlagen anzeigen')
        ]),
        sub('melden', 'Fehler oder Wunsch melden')
    ]),
    command('runde', 'Eigene Runde steuern', [
        sub('verwalten', 'Eigene Runde oder als Moderation eine andere Runde verwalten', [
            option('leitung', 'Spielleitung einer anderen Runde · nur Moderation', 6)
        ]),
        sub('verlängern', 'Spielzeit verlängern', [
            option('dauer', 'Zusätzliche Spielzeit', 3, false, { choices: choices(['10m', '30m', '1h']) })
        ]),
        sub('spotlight', 'Eigene Runde eine Stunde hervorheben')
    ]),
    command('spielprofil', 'Profil, Spielalarme und Stammgruppe', [
        sub('anzeigen', 'Spielprofil anzeigen', [{ ...who, required: false }]),
        sub('gamertags', 'Gamertags bearbeiten'),
        sub('farbe', 'Eigene Farbe festlegen', [
            option('voreinstellung', 'Farbe', 3, false, {
                choices: Object.entries(colors).map(([name, value]) => ({ name, value }))
            }),
            option('hex', '#RRGGBB')
        ]),
        group('alarm', 'Spielalarme per DM', manage(game)),
        group('squad', 'Stammgruppe', manage(who)),
        sub('rangliste', 'Top 10 anzeigen', [
            option('typ', 'Sortierung', 3, false, { choices: choices(['suchen', 'teilnahmen', 'ruf']) })
        ]),
        sub('rolle', 'Mitspieler-Rolle erhalten oder abgeben')
    ]),
    command('spielersuche-mod', 'Moderation der Spielersuche', [
        sub('sperren', 'Mitglied sperren', [who, option('grund', 'Begründung')]),
        sub('entsperren', 'Sperre aufheben', [who]),
        sub('sperrliste', 'Sperrliste anzeigen')
    ]),
    {
        ...command('spielersuche-admin', 'Spielersuche einrichten und verwalten', [
            sub('setup', 'Kanäle, Rolle und private Räume einrichten', [
                channel('kanal'),
                channel('interface'),
                channel('logkanal'),
                option('rolle', 'Mitspieler-Rolle', 8),
                option('räume', 'Private Räume', 5)
            ]),
            sub('moderation', 'Moderationsrolle, Moderationskanal und Rufwarnung', [
                option('modrolle', 'Moderationsrolle', 8),
                channel('logkanal'),
                option('rufschwelle', 'Warnung ab diesem negativen Ruf', 4, false, { max_value: -1 }),
                option('warnung-aus', 'Rufwarnung ausschalten', 5)
            ]),
            group('ki', 'Fun-KI im Rundenchat', [
                sub('status', 'Status anzeigen'),
                sub('an', 'KI einschalten'),
                sub('aus', 'KI ausschalten'),
                sub('anweisungen', 'Anweisungen ändern', [
                    option('prompt', 'Neue Anweisungen'),
                    option('zuruecksetzen', 'Standard verwenden', 5)
                ])
            ]),
            sub('neu-laden', 'Discord-Abgleich der Spielersuche neu starten'),
            sub('zurücksetzen', 'Runden, Einstellungen und automatisch erstellte Kanäle löschen', [
                option('bestätigung', 'Zum Löschen SPIELERSUCHE eingeben', 3, true)
            ])
        ]),
        default_member_permissions: MANAGE_GUILD
    }
];

// "command group-or-sub" → internal operation of discord.js
const routes = {
    'spielersuche starten': 'start',
    'spielersuche liste': 'list',
    'spielersuche wiederholen': 'repeat',
    'spielersuche vorlage': 'template',
    'spielersuche melden': 'report',
    'runde verwalten': 'manage',
    'runde verlängern': 'extend',
    'runde spotlight': 'spotlight',
    'spielprofil anzeigen': 'profile',
    'spielprofil gamertags': 'tags',
    'spielprofil farbe': 'color',
    'spielprofil alarm': 'watch',
    'spielprofil squad': 'squad',
    'spielprofil rangliste': 'ranking',
    'spielprofil rolle': 'role',
    'spielersuche-mod sperren': 'ban',
    'spielersuche-mod entsperren': 'unban',
    'spielersuche-mod sperrliste': 'banlist',
    'spielersuche-admin setup': 'setup',
    'spielersuche-admin moderation': 'moderation',
    'spielersuche-admin ki': 'ai',
    'spielersuche-admin neu-laden': 'restart',
    'spielersuche-admin zurücksetzen': 'reset'
};

/**
 * Internal operation of a slash command.
 *
 * @param {string} [command] -> Command name.
 * @param {{ group?: string, sub?: string }} [o] -> Parsed options.
 * @returns {string|undefined} -> Operation such as 'start', undefined for buttons and unknown commands.
 */
function route(command, o = {}) {
    return command ? routes[command + ' ' + (o.group || o.sub)] : undefined;
}

function settingsPatch(operation, o) {
    switch (operation) {
        case 'setup':
            return { board: o.kanal, panel: o.interface, log: o.logkanal, role: o.rolle, rooms: o.räume };
        case 'moderation':
            return { modRole: o.modrolle, log: o.logkanal, threshold: o['warnung-aus'] ? null : o.rufschwelle };
        case 'ai':
            if (o.sub === 'anweisungen') return { prompt: o.zuruecksetzen ? null : o.prompt };
            if (o.sub !== 'status') return { funAi: o.sub === 'an' };
    }
    return null;
}
module.exports = { commands, route, settingsPatch, colors };
