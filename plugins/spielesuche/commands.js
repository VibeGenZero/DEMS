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
const start = option('start', 'Start als 20:00, +2h oder ISO-Zeit');
const manage = (item) => [
    sub('hinzufügen', 'Hinzufügen', [item]),
    sub('entfernen', 'Entfernen', [item]),
    sub('liste', 'Liste anzeigen')
];
const channel = (name, required = false) => option(name, 'Textkanal', 7, required, { channel_types: [0, 5] });
const commands = [
    command('runde', 'Rundensteuerung öffnen', [
        sub('verwalten', 'Eigene Runde oder als Moderation eine andere Runde verwalten', [
            option('leitung', 'Spielleitung einer anderen Runde · nur Moderation', 6)
        ])
    ]),
    command('spielersuche', 'Neue Runde vorbereiten', [game, start, ...details]),
    command('spielersuche-planen', 'Runde mit Voranmeldung planen', [game, { ...start, required: true }, ...details]),
    command('sucheliste', 'Offene Runden suchen', [
        { ...game, required: false },
        platform,
        option('seite', 'Seite mit bis zu 100 Runden', 4, false, { min_value: 1 })
    ]),
    command('wiedersuche', 'Letzte Runde erneut starten', [duration]),
    command('verlaengern', 'Eigene Suche verlängern', [
        option('dauer', 'Zusätzliche Spielzeit', 3, false, { choices: choices(['10m', '30m', '1h']) })
    ]),
    command('spotlight', 'Eigene Suche eine Stunde hervorheben'),
    command('farbe', 'Eigene Farbe festlegen', [
        option('voreinstellung', 'Farbe', 3, false, {
            choices: Object.entries(colors).map(([name, value]) => ({ name, value }))
        }),
        option('hex', '#RRGGBB')
    ]),
    command('vorlage', 'Persönliche Vorlagen', [
        sub('speichern', 'Vorlage anlegen oder ersetzen', [title, game, ...details.slice(0, 6)]),
        sub('starten', 'Vorlage starten', [title, duration]),
        sub('löschen', 'Vorlage löschen', [title]),
        sub('liste', 'Vorlagen anzeigen')
    ]),
    command('watchlist', 'Spielalarme verwalten', manage(game)),
    command('squad', 'Stammgruppe verwalten', manage(who)),
    command('profil', 'Spielprofil anzeigen', [{ ...who, required: false }]),
    command('gamertag', 'Gamertags ändern', [
        option('tags', 'Plattformen und Namen', 3, true),
        option('sichtbar', 'Für Mitspieler anzeigen', 5)
    ]),
    command('rangliste', 'Top 10 anzeigen', [
        option('typ', 'Sortierung', 3, false, { choices: choices(['suchen', 'teilnahmen', 'ruf']) })
    ]),
    command('account', 'Verfügbare Funktionen anzeigen'),
    command('rolle', 'Mitspieler-Rolle wechseln'),
    command('report', 'Fehler oder Wunsch melden'),
    command('setup', 'Spielesuche einrichten', [
        channel('kanal'),
        channel('interface'),
        channel('logkanal'),
        option('rolle', 'Mitspieler-Rolle', 8),
        option('räume', 'Private Räume', 5)
    ]),
    command('spielersuche-bann', 'Mitglied sperren', [who, option('grund', 'Begründung')]),
    command('spielersuche-unbann', 'Sperre aufheben', [who]),
    command('spielersuche-bannliste', 'Sperrliste anzeigen'),
    command('setlogkanal', 'Moderationskanal ändern', [channel('kanal', true)]),
    command('setmodrole', 'Moderationsrolle festlegen', [option('rolle', 'Moderationsrolle', 8, true)]),
    command('setrufschwelle', 'Warnung bei negativem Ruf', [
        option('schwelle', 'Negativer Grenzwert', 4, false, { max_value: -1 }),
        option('deaktivieren', 'Warnung aus', 5)
    ]),
    command('ki', 'Fun-KI im Gruppenchat verwalten', [
        sub('status', 'Status anzeigen'),
        sub('aktivieren', 'KI aktivieren'),
        sub('deaktivieren', 'KI ausschalten'),
        sub('systemprompt', 'Anweisungen ändern', [
            option('prompt', 'Neue Anweisungen'),
            option('zuruecksetzen', 'Standard verwenden', 5)
        ])
    ]),
    command('restart', 'Discord-Abgleich der Spielesuche neu starten'),
    command('reset', 'Runden, Plugin-Konfiguration und automatisch erstellte Kanäle löschen', [
        option('bestätigung', 'Zum Löschen SPIELESUCHE eingeben', 3, true)
    ])
];

function settingsPatch(command, o) {
    switch (command) {
        case 'setup':
            return { board: o.kanal, panel: o.interface, log: o.logkanal, role: o.rolle, rooms: o.räume };
        case 'setlogkanal':
            return { log: o.kanal };
        case 'setmodrole':
            return { modRole: o.rolle };
        case 'setrufschwelle':
            return { threshold: o.deaktivieren ? null : o.schwelle };
        case 'ki':
            if (o.sub === 'systemprompt') return { prompt: o.zuruecksetzen ? null : o.prompt };
            if (o.sub !== 'status') return { funAi: o.sub === 'aktivieren' };
    }
    return null;
}
module.exports = { commands, settingsPatch };
