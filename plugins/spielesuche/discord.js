const { commands, route, settingsPatch } = require('./commands');
const { clean, validate, discordAvatar } = require('./game');
const { drafts } = require('./draft');
const { rankings } = require('./community');

function discord(ctx, { check, active, profiles, act, ban, remove, feedback, spotlightReadyAt }) {
    const db = ctx.data;
    const stamp = (time, format) => '<t:' + Math.floor(Date.parse(time) / 1000) + ':' + format + '>';
    const draft = drafts({
        check,
        active,
        avatar: async (id) => discordAvatar(await Promise.resolve().then(() => ctx.members.get(id)).then((m) => m?.avatar, () => ''))
    });
    const MENU = ['manage', 'close', 'confirmClose', 'cancelClose', 'extend10', 'extend30', 'extend', 'spotlight', 'voice', 'endVoice', 'kick'];
    const LENGTH = { extend10: '10m', extend30: '30m', extend: '1h' };
    // Private answer with a heading: a list as bullet lines, or the empty text.
    const card = (title, lines, empty) => ({ title, text: lines.filter(Boolean).join('\n') || empty });
    const bullets = (items) => items.map((item) => '- ' + item);

    // Flat management menu: the host gets every control, moderators removal and closing.
    async function menu(round, owner, settings, notice = '') {
        const begun = Date.parse(round.start) <= Date.now();
        const lines = notice ? ['**' + notice + '**'] : [];
        lines.push(
            (begun
                ? 'Läuft bis ' + stamp(round.end, 't') + ' (' + stamp(round.end, 'R') + ')'
                : 'Start ' + stamp(round.start, 'f') + ' · Ende ' + stamp(round.end, 't')) +
                ' · ' + round.players.length + '/' + round.size + ' Plätze'
        );
        const rows = [];
        if (owner) {
            const ready = await spotlightReadyAt(round, settings);
            if (round.spotlight) lines.push('Spotlight aktiv bis ' + stamp(round.boostUntil, 't') + '.');
            else if (ready) lines.push('Spotlight wieder verfügbar ' + stamp(ready, 'R') + '.');
            rows.push([['extend10', '+10 Min.', 2], ['extend30', '+30 Min.', 2], ['extend', '+1 Std.', 2], ['spotlight', 'Spotlight', 1, !!(ready || round.spotlight)]]);
            const voice = settings.rooms ? [round.voice === false ? ['voice', 'Sprachraum öffnen', 2] : ['endVoice', 'Sprachraum schließen', 2]] : [];
            rows.push([...voice, ['close', 'Runde beenden', 4]]);
        } else rows.push([['close', 'Runde beenden', 4]]);
        const guests = round.players.filter((p) => p.userId !== round.host).map((p) => ({ id: p.userId, name: p.name }));
        return { id: round.id, title: round.game + ' verwalten', text: lines.join('\n'), rows, guests };
    }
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
        const op = route(command, o);
        check(!command || op, 'Unbekannter Befehl.');
        const settings = await ctx.settings.get();
        const mod =
            admin || (!!settings.modRole && settings.modRole !== settings.role && roles.includes(settings.modRole));
        const play = (action, body = {}) =>
            act({ ...body, userId, name: input.name, action }, admin || (mod && ['kick', 'close'].includes(action)));
        const drafted = await draft.handle(input, play);
        if (drafted !== undefined) return drafted;
        if (['setup', 'moderation', 'ai', 'restart', 'reset'].includes(op)) check(admin, 'Nur für Administratoren.', 403);
        const patch = settingsPatch(op, o);
        if (patch) {
            const values = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
            check(
                op === 'setup' || Object.keys(values).length,
                'Bitte Einstellungen angeben oder System → Plugins öffnen.'
            );
            return op === 'setup' ? { settings: values, setup: true } : { settings: values };
        }
        if (action === 'preset') {
            const game = (await profiles.presets())[Number(input.value)];
            check(game, 'Spiel nicht gefunden.');
            return draft.open(userId, game, undefined, input.timezone);
        }
        if (action === 'customSave') {
            const f = input.fields || {};
            const game = validate({ game: f.game, platform: f.platform, size: Number(f.size || 4), note: f.note }, check);
            return draft.open(userId, game, undefined, input.timezone);
        }
        if (action === 'reportSave') return play('report', { id, reason: input.reason });
        if (action === 'feedback') return feedback(input);
        if (action === 'tags') return play('profile', { tags: o.tags });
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
        if (op === 'manage' || (!command && MENU.includes(action))) {
            const round = op === 'manage'
                ? games.find(g => g.host === (o.leitung || userId))
                : games.find(g => g.id === id);
            check(round, 'Keine passende Spielrunde gefunden.');
            const owner = round.host === userId;
            check(owner || mod, 'Nur die Spielleitung oder die Moderation kann diese Runde verwalten.', 403);
            const step = op === 'manage' ? 'manage' : action;
            if (step === 'confirmClose') return play('close', { id: round.id });
            if (step === 'close') {
                return { id: round.id, title: round.game + ' beenden?', text: '„' + round.game + '“ für alle beenden? Die Suche wird geschlossen.',
                    rows: [[['cancelClose', 'Abbrechen', 2], ['confirmClose', 'Runde beenden', 4]]] };
            }
            let notice = '';
            if (!['manage', 'cancelClose'].includes(step)) {
                // A kick menu sends its page index as target and the chosen member as value.
                notice = await play(LENGTH[step] ? 'extend' : step, { id: round.id, duration: LENGTH[step], target: input.value || input.target });
            }
            const fresh = (await active()).find(g => g.id === round.id) || round;
            return menu(fresh, owner, settings, notice);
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
        switch (op) {
            case 'start':
                return draft.open(userId, { ...validate(game, check), invite: o.squad === true }, o.start, input.timezone);
            case 'repeat':
                return play('repeat', { duration: o.laufzeit });
            case 'extend':
                return play('extend', { id: own?.id, duration: o.dauer });
            case 'spotlight':
                return play('spotlight', { id: own?.id });
            case 'color':
                return play('color', { color: o.hex || o.voreinstellung });
            case 'role':
                return play(roles.includes(settings.role) ? 'unrole' : 'role');
            case 'profile': {
                const target = o.user || userId;
                const { stats, tags, score } = await profiles.visible(target, target === userId);
                return {
                    ...card('Spielprofil', [
                        '<@' + target + '> · Ruf ' + score,
                        stats && '**' + stats.hosted + '** Suchen · **' + stats.joined + '** Teilnahmen',
                        stats?.last && 'Zuletzt aktiv ' + stamp(stats.last, 'R'),
                        stats?.favorites?.length && '**Lieblingsspiele** ' + stats.favorites.map((f) => f.game + ' (' + f.count + ')').join(', '),
                        tags && '**Gamertags** ' + tags
                    ]),
                    buttons:
                        target === userId
                            ? [
                                  ['toggleStats', 'Statistik umschalten', 2],
                                  ['toggleTags', 'Gamertags umschalten', 2]
                              ]
                            : []
                };
            }
            case 'ranking': {
                const kinds = ['suchen', 'teilnahmen', 'ruf'];
                const index = Math.max(0, kinds.indexOf(o.typ || 'suchen'));
                const title = 'Rangliste · ' + ['Suchen', 'Teilnahmen', 'Ruf'][index];
                return card(title, (await rankings(db))[index].map((r, i) => i + 1 + '. ' + r.name + ' · ' + r.value), 'Noch keine Einträge.');
            }
            case 'list': {
                const matches = games.filter((g) =>
                    [g.game, g.platform || ''].every((v, i) =>
                        v.toLowerCase().includes(clean([o.spiel, o.plattform][i]).toLowerCase())
                    )
                );
                const page = o.seite || 1;
                const current = matches.slice((page - 1) * 100, page * 100);
                return {
                    title: 'Offene Runden',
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
            case 'template':
                if (o.sub === 'liste')
                    return card('Deine Vorlagen', bullets((await profiles.templates(userId)).map((t) => '**' + t.title + '** · ' + t.game)), 'Keine Vorlagen.');
                return play({ speichern: 'save', starten: 'launch', löschen: 'forget' }[o.sub], {
                    ...game,
                    title: o.name
                });
            case 'watch':
            case 'squad': {
                const squad = op === 'squad';
                const items = squad
                    ? (await db.get('squads', userId))?.ids || []
                    : ((await db.get('watch', userId))?.game || '').split(',').map(clean).filter(Boolean);
                if (o.sub === 'liste')
                    return card(squad ? 'Deine Stammgruppe' : 'Dein Spielalarm', bullets(items.map((v) => (squad ? '<@' + v + '>' : v))), 'Liste leer.');
                const value = squad ? o.user : clean(o.spiel);
                const next = items.filter((v) => v.toLowerCase() !== value.toLowerCase());
                if (o.sub === 'hinzufügen') next.push(value);
                return play(squad ? 'squad' : 'watch', { game: next.join(',') });
            }
            case 'ai':
                return card('Fun-KI', [
                    (settings.funAi ? 'Aktiviert' : 'Ist aus') + ' · Die globale Discord-KI muss eingerichtet sein.'
                ]);
            case 'ban':
            case 'unban':
            case 'banlist':
                check(mod, 'Keine Moderationsrechte.', 403);
                if (op === 'banlist')
                    return card('Sperrliste', bullets((await db.list('bans')).map((b) => '<@' + b.userId + '>' + (b.reason ? ' · ' + b.reason : ''))), 'Keine Sperren.');
                return ban({ target: o.user, reason: o.grund, remove: op === 'unban' }, input);
            case 'reset':
                check(o.bestätigung === 'SPIELERSUCHE', 'Bitte zur Bestätigung SPIELERSUCHE eingeben.', 403);
                for (const g of games) await remove(g);
                await ctx.audit('group.reset', userId, 'Alle Spielrunden beendet');
                return { settings: {}, reset: true };
            case 'restart':
                return { refresh: true, text: 'Interface wird aktualisiert.' };
            default:
                return play(action, { id, target: input.value || input.target, values: input.values, duration: input.duration });
        }
    }
    return { handle, commands };
}
module.exports = { discord };
