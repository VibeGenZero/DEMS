const { commands, settingsPatch } = require('./commands');
const { clean, validate } = require('./game');
const { rankings } = require('./community');

function discord(ctx, { check, active, profiles, act, ban, remove, feedback, spotlightReadyAt }) {
    const db = ctx.data;
    const pending = new Map();
    const preview = (userId, game) => {
        const token = require('node:crypto').randomUUID();
        for (const [id, row] of pending) if (row.until < Date.now() || row.userId === userId) pending.delete(id);
        pending.set(token, { userId, game, until: Date.now() + 300000 });
        return {
            text: [
                game.game,
                game.platform,
                game.size + ' Plätze',
                game.duration,
                game.start || 'Sofort',
                game.note,
                game.shop
            ]
                .filter(Boolean)
                .join(' · '),
            id: token,
            buttons: [
                ['confirm', 'Veröffentlichen', 3],
                ['cancel', 'Abbrechen', 2]
            ],
            options: game.options
        };
    };
    async function handle(input) {
        const { userId, action, command, id, admin, roles = [], options: o = {} } = input;
        if (action === 'autocomplete') {
            const stats = await db.get('stats', userId);
            const names = new Set([
                ...(stats?.favorites || []).map((f) => f.game),
                ...(await profiles.presets()).map((p) => p.game),
                ...(await db.list('games')).map((g) => g.game)
            ]);
            return [...names].filter((n) => n.toLowerCase().includes(clean(input.value).toLowerCase())).slice(0, 25);
        }
        if (!command && action === 'create') return act(input, admin);
        const settings = await ctx.settings.get();
        const mod =
            admin || (!!settings.modRole && settings.modRole !== settings.role && roles.includes(settings.modRole));
        const play = (action, body = {}) =>
            act({ ...body, userId, name: input.name, action }, admin || (mod && ['kick', 'close'].includes(action)));
        const patch = settingsPatch(command, o);
        if (patch) {
            check(admin, 'Nur für Administratoren.', 403);
            const values = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
            check(
                command === 'setup' || Object.keys(values).length,
                'Bitte Einstellungen angeben oder System → Plugins öffnen.'
            );
            return { settings: values };
        }
        if (action === 'preset') {
            const game = (await profiles.presets())[Number(input.value)];
            check(game, 'Spiel nicht gefunden.');
            return preview(userId, game);
        }
        if (['confirm', 'cancel', 'choice', 'capacity'].includes(action)) {
            const draft = pending.get(id);
            check(draft?.userId === userId && draft.until > Date.now(), 'Vorschau abgelaufen.');
            if (action === 'capacity') {
                draft.game = { ...draft.game, size: Number(input.value) };
                return 'Plätze angepasst.';
            }
            if (action === 'choice') {
                const option = draft.game.options[Number(input.target)];
                check(option?.choices.includes(input.value), 'Ungültige Auswahl.');
                draft.selection ||= {};
                draft.selection[option.name] = input.value;
                return option.name + ': ' + input.value;
            }
            pending.delete(id);
            if (action === 'cancel') return 'Abgebrochen.';
            const note = [draft.game.note, ...Object.entries(draft.selection || {}).map(([key, value]) => key + ': ' + value)].filter(Boolean).join(' · ');
            return (await play('create', { ...draft.game, note })) + ' Mit /runde verwalten kannst du die Runde anpassen oder beenden.';
        }
        if (action === 'feedback') return feedback(input);
        if (action === 'modBan' || action === 'ignore') {
            check(mod, 'Keine Moderationsrechte.', 403);
            if (action === 'ignore') return 'Warnung zur Kenntnis genommen.';
            return ban({ target: id, reason: 'Rufwarnung' }, input);
        }
        if (action === 'toggleStats' || action === 'toggleTags') {
            const p = await profiles.preferences(userId);
            return play(
                'profile',
                action === 'toggleStats' ? { showStats: p.showStats === false } : { showTags: !p.showTags }
            );
        }
        const games = await active();
        const own = games.find((g) => g.host === userId);
        if (command === 'runde' || ['manage', 'duration', 'participants', 'close', 'confirmClose', 'cancelClose'].includes(action)) {
            const round = command === 'runde'
                ? games.find(g => g.host === (o.leitung || userId))
                : games.find(g => g.id === id);
            check(round, 'Keine passende Spielrunde gefunden.');
            const owner = round.host === userId;
            check(owner || mod, 'Nur die Spielleitung oder die Moderation darf diese Runde verwalten.', 403);
            const menu = (text, buttons) => ({ id: round.id, text, buttons });
            if (action === 'confirmClose') return play('close', { id: round.id });
            if (action === 'close') return menu('„' + round.game + '“ für alle beenden? Die Suche wird geschlossen.', [
                ['cancelClose', 'Abbrechen', 2], ['confirmClose', 'Runde beenden', 4]
            ]);
            if (action === 'participants') {
                const guests = round.players.filter(p => p.userId !== round.host);
                return { ...menu(guests.length ? 'Wen möchtest du entfernen?' : 'Keine weiteren Teilnehmer.', [['manage', 'Zurück', 2]]),
                    guests: guests.map(p => ({ id: p.userId, name: p.name })) };
            }
            if (action === 'duration') {
                check(owner, 'Nur die Spielleitung darf verlängern.', 403);
                return menu('Wie lange möchtest du verlängern?', [
                    ['extend10', '+10 Min.', 2], ['extend30', '+30 Min.', 2], ['extend', '+1 Stunde', 1]
                ]);
            }
            const buttons = [];
            const lines = ['**' + round.game + ' verwalten**', 'Ende <t:' + Math.floor(Date.parse(round.end) / 1000) + ':f>'];
            if (owner) {
                const ready = await spotlightReadyAt(round, settings);
                buttons.push(['duration', 'Verlängern', 1], ['spotlight', 'Spotlight', 2, !!(ready || round.spotlight)]);
                if (ready) lines.push('Spotlight wieder verfügbar <t:' + Math.floor(Date.parse(ready) / 1000) + ':R>.');
                if (round.spotlight) lines.push('Spotlight aktiv.');
                if (settings.rooms) buttons.push(round.voice === false ? ['voice', 'Sprachraum öffnen', 2] : ['endVoice', 'Sprachraum schließen', 2]);
            }
            buttons.push(['participants', 'Teilnehmer', 2], ['close', 'Runde beenden', 4]);
            return menu(lines.join('\n'), buttons);
        }
        if (action === 'join' || action === 'chooseJoin') {
            const gameId = action === 'chooseJoin' ? input.value : id;
            const round = games.find(g => g.id === gameId);
            const text = await play('join', { id: gameId });
            if (Date.parse(round.start) > Date.now()) return 'Du bist vorgemerkt. Zum Start erhältst du eine Erinnerung.';
            return settings.rooms ? { text, roomFor: gameId } : text;
        }
        const game = {
            game: o.spiel,
            platform: o.plattform,
            note: o.kommentar,
            shop: o.shoplink,
            size: o.max,
            duration: o.laufzeit,
            voice: o.voice
        };
        switch (command) {
            case 'spielersuche':
            case 'spielersuche-planen':
                return preview(userId, {
                    ...validate(game, check),
                    start: o.start,
                    invite: o.squad,
                    timezone: input.timezone
                });
            case 'wiedersuche':
                return play('repeat', { duration: o.laufzeit });
            case 'verlaengern':
                return play('extend', { id: own?.id, duration: o.dauer });
            case 'spotlight':
                return play('spotlight', { id: own?.id });
            case 'farbe':
                return play('color', { color: o.hex || o.voreinstellung });
            case 'rolle':
                return play(roles.includes(settings.role) ? 'unrole' : 'role');
            case 'gamertag':
                return play('profile', { tags: o.tags, showTags: o.sichtbar });
            case 'account':
                return 'Alle Funktionen sind kostenlos. 20 Spielalarme, 3 Vorlagen, 10 Squad-Mitglieder, Spotlight, Farben und vollständige Profile. Keine serverweite Suchgrenze.';
            case 'profil': {
                const target = o.user || userId;
                const { stats, tags, score } = await profiles.visible(target, target === userId);
                return {
                    text: [
                        'Profil von <@' + target + '> · Ruf ' + score,
                        stats && stats.hosted + ' Suchen · ' + stats.joined + ' Teilnahmen',
                        stats?.last && 'Letzte Aktivität: <t:' + Math.floor(Date.parse(stats.last) / 1000) + ':R>',
                        stats?.favorites?.map((f) => f.game + ' (' + f.count + ')').join(', '),
                        tags
                    ]
                        .filter(Boolean)
                        .join('\n'),
                    buttons:
                        target === userId
                            ? [
                                  ['toggleStats', 'Statistik umschalten', 2],
                                  ['toggleTags', 'Gamertags umschalten', 2]
                              ]
                            : []
                };
            }
            case 'rangliste': {
                const index = ['suchen', 'teilnahmen', 'ruf'].indexOf(o.typ || 'suchen');
                return (
                    (await rankings(db))[index].map((r, i) => i + 1 + '. ' + r.name + ' · ' + r.value).join('\n') ||
                    'Noch keine Einträge.'
                );
            }
            case 'sucheliste': {
                const matches = games.filter((g) =>
                    [g.game, g.platform || ''].every((v, i) =>
                        v.toLowerCase().includes(clean([o.spiel, o.plattform][i]).toLowerCase())
                    )
                );
                const page = o.seite || 1;
                const current = matches.slice((page - 1) * 100, page * 100);
                return {
                    text: current.length
                        ? 'Wähle eine Runde zum Beitreten. Seite ' + page + ' von ' + Math.ceil(matches.length / 100)
                        : 'Keine passenden Runden.',
                    join: current.map((g) => ({
                        id: g.id,
                        label:
                            g.game +
                            ' · ' +
                            g.players.length +
                            '/' +
                            g.size +
                            ' · ' +
                            g.players.find((p) => p.userId === g.host).name
                    }))
                };
            }
            case 'vorlage':
                if (o.sub === 'liste')
                    return (
                        (await profiles.templates(userId)).map((t) => t.title + ' · ' + t.game).join('\n') ||
                        'Keine Vorlagen.'
                    );
                return play({ speichern: 'save', starten: 'launch', löschen: 'forget' }[o.sub], {
                    ...game,
                    title: o.name
                });
            case 'watchlist':
            case 'squad': {
                const squad = command === 'squad';
                const items = squad
                    ? (await db.get('squads', userId))?.ids || []
                    : ((await db.get('watch', userId))?.game || '').split(',').map(clean).filter(Boolean);
                if (o.sub === 'liste')
                    return items.map((v) => (squad ? '<@' + v + '>' : v)).join(', ') || 'Liste leer.';
                const value = squad ? o.user : clean(o.spiel);
                const next = items.filter((v) => v.toLowerCase() !== value.toLowerCase());
                if (o.sub === 'hinzufügen') next.push(value);
                return play(squad ? 'squad' : 'watch', { game: next.join(',') });
            }
            case 'ki':
                return (
                    'Fun-KI: ' +
                    (settings.funAi ? 'aktiviert' : 'aus') +
                    ' · Globale Discord-KI muss eingerichtet sein.'
                );
            case 'spielersuche-bann':
            case 'spielersuche-unbann':
            case 'spielersuche-bannliste':
                check(mod, 'Keine Moderationsrechte.', 403);
                if (command.endsWith('liste'))
                    return (
                        (await db.list('bans')).map((b) => b.userId + ' · ' + (b.reason || '')).join('\n') ||
                        'Keine Sperren.'
                    );
                return ban({ target: o.user, reason: o.grund, remove: command.endsWith('unbann') }, input);
            case 'reset':
                check(admin && o.bestätigung === 'SPIELESUCHE', 'Admin und Bestätigung erforderlich.', 403);
                for (const g of games) await remove(g);
                await ctx.audit('group.reset', userId, 'Alle Spielrunden beendet');
                return { settings: {}, reset: true };
            case 'restart':
                check(admin, 'Nur für Administratoren.', 403);
                return { refresh: true, text: 'Interface wird aktualisiert.' };
            default:
                if (action === 'extend10') return play('extend', { id, duration: '10m' });
                if (action === 'extend30') return play('extend', { id, duration: '30m' });
                return play(action, { id, target: input.target || input.value, duration: input.duration });
        }
    }
    return { handle, commands };
}
module.exports = { discord };
