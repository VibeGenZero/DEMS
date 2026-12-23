const { rate, count, rankings } = require('./community');
const { randomUUID } = require('node:crypto');

const { hour, iso, clean, durations, startTime, post, shopHosts } = require('./game');
const { dashboard, roundInput } = require('./rounds');
const { validateAvailability, matches } = require('./availability');
const { describe, vacancy, TAG_PLATFORMS } = require('./labels');
const { colors } = require('./commands');

exports.register = function register(ctx) {
    const db = ctx.data;
    let tail = Promise.resolve();
    function serial(fn) {
        const result = tail.then(fn);
        tail = result.catch(() => {});
        return result;
    }
    function check(ok, message, status = 400) {
        if (!ok) throw ctx.httpError(status, message);
    }
    // Delivery must never block the game queue or reject outside it.
    async function sendDm(userId, message) {
        try { await ctx.discord.sendDM(userId, message); }
        catch { ctx.log.warn('Eine Direktnachricht zur Spielrunde konnte nicht zugestellt werden.'); }
    }
    const profiles = require('./profile').profiles(ctx, check);
    const series = require('./schedule').schedule(ctx, check);
    // One lookup per member and request; unknown members keep the seat name.
    function memberLookup() {
        const seen = new Map();
        return (id) => {
            if (!seen.has(id)) seen.set(id, Promise.resolve().then(() => ctx.members.get(id)).catch(() => null));
            return seen.get(id);
        };
    }
    async function spotlightReadyAt(group, settings) {
        if (!group || group.spotlight || !settings.spotlightCooldown) return null;
        const endedAt = group.boostUntil || (await db.get('spotlights', group.host))?.endedAt;
        const ready = Date.parse(endedAt) + Number(settings.spotlightCooldown) * 60000;
        return ready > Date.now() ? iso(ready) : null;
    }
    async function remove(group, skipped = false) {
        await series.consume(group);
        if (!skipped && group.players.some((p) => p.userId === group.host)) {
            // Carry the actual end across rounds, including early closure and delayed cleanup.
            if (group.boostUntil && (await ctx.settings.get()).spotlightCooldown) {
                const endedAt = iso(Math.min(Date.now(), Date.parse(group.end), Date.parse(group.boostUntil)));
                await db.set('spotlights', group.host, { userId: group.host, endedAt });
            }
            if (Date.parse(group.start) <= Date.now()) await db.set('metrics', group.id, require('./management').metrics(group));
            const until = Math.min(Date.now(), Date.parse(group.end)) + 24 * hour;
            if (Date.parse(group.start) <= Date.now() && until > Date.now()) {
                await db.set('eventSources', group.id, {
                    userId: group.host, game: group.game, note: group.note || '', size: group.size, start: group.start,
                    end: group.end, bannerId: group.bannerId || '', until: iso(until)
                });
            }
        }
        if (
            !skipped && group.players.some((p) => p.userId === group.host) &&
            group.players.length > 1 &&
            Date.parse(group.start) <= Date.now()
        ) {
            const until = iso(Date.now() + 24 * hour);
            for (const p of group.players) {
                await db.set('history', group.id + '_' + p.userId, {
                    userId: p.userId,
                    gameId: group.id,
                    game: group.game,
                    until,
                    players: group.players.map(({ userId, name }) => ({ userId, name }))
                });
                void sendDm(p.userId, {
                    group: {
                        kind: 'rating',
                        id: group.id,
                        players: group.players
                            .filter((v) => v.userId !== p.userId)
                            .sort((a, b) => Number(b.userId === group.host) - Number(a.userId === group.host))
                    },
                    text: ratingHead(group.game) +
                        '\nBewerte deine Mitspieler bis ' + stamp(until) + '. Jede Person einmal, positiv oder negativ.'
                });
            }
        }
        for (const seat of group.players) await db.delete('seats', seat.id);
        await db.delete('games', group.id);
    }
    async function active() {
        await series.sync();
        for (const collection of ['history', 'eventSources']) {
            for (const row of await db.list(collection)) {
                if (Date.parse(row.until) <= Date.now()) await db.delete(collection, row.id);
            }
        }
        const games = await db.list('games');
        if (!games.length) return [];
        const seats = await db.list('seats');
        const preferences = new Map((await db.list('profiles')).map((p) => [p.userId, p]));
        const stats = new Map((await db.list('stats')).map((p) => [p.userId, p]));
        const result = [];
        const now = Date.now();
        for (const game of games) {
            const players = seats
                .filter((s) => s.gameId === game.id)
                .map((s) => {
                    const prefs = preferences.get(s.userId);
                    const row = stats.get(s.userId);
                    return {
                        ...s,
                        color: prefs?.color,
                        tags: prefs?.showTags ? prefs.tags : '',
                        stats: row && prefs?.showStats !== false ? { hosted: row.hosted, joined: row.joined } : null
                    };
                });
            const group = { ...game, players, spotlight: Date.parse(game.boostUntil) > now };
            if (Date.parse(game.end) <= now || !players.some((p) => p.userId === game.host)) {
                await remove(group);
                continue;
            }
            if (game.planned && !game.started && Date.parse(game.start) <= now) {
                await db.update('games', game.id, { started: true });
                for (const p of players) void sendDm(p.userId, { text: game.game + ' startet jetzt.' });
            }
            if (!game.reminded && Date.parse(game.end) - now <= 600000 && Date.parse(game.start) <= now) {
                await db.update('games', game.id, { reminded: true });
                for (const p of players)
                    void sendDm(p.userId, {
                        text: game.game + ' endet bald. Die Spielleitung kann über „Verwalten“ oder /runde verlängern weiterspielen.'
                    });
            }
            result.push(group);
        }
        return result.sort((a, b) => Number(b.spotlight) - Number(a.spotlight) || a.start.localeCompare(b.start));
    }
    async function feedback({ userId, kind, reason, id }) {
        const text = clean(reason);
        check(text && text.length <= 1800, 'Bitte einen Text mit bis zu 1800 Zeichen eingeben.');
        const key = id ? id + '_' + userId : randomUUID();
        const all = await db.list('reports');
        check(
            !all.some((r) => r.id === key) && all.filter((r) => r.userId === userId && !r.resolved).length < 10,
            'Meldung bereits erfasst oder zu viele offene Meldungen.'
        );
        await db.set('reports', key, { userId, kind: clean(kind).slice(0, 50), text, created: iso(Date.now()) });
        if ((await ctx.settings.get()).log)
            await ctx.discord.sendChannelMessage('log', { text: 'Meldung von ' + userId + ': ' + text });
        return 'Meldung gespeichert.';
    }
    const stamp = (time) => '<t:' + Math.floor(Date.parse(time) / 1000) + ':R>';
    const ratingHead = (game) => '### Runde beendet: ' + game;
    // Fellow players a member has not rated yet, in the order of the round.
    async function unrated(gameId, userId, players) {
        const open = [];
        for (const p of players) {
            if (p.userId !== userId && !(await db.get('votes', gameId + '_' + userId + '_' + p.userId))) {
                open.push({ userId: p.userId, name: p.name });
            }
        }
        return open;
    }
    // One vote, then a reputation warning to the log channel when the target drops below the threshold.
    async function vote(group, userId, target, score, settings) {
        try {
            await rate(db, group, userId, target, score);
        } catch {
            throw ctx.httpError(400, 'Nur eine Bewertung pro Mitspieler ab Spielbeginn möglich.');
        }
        if (settings.threshold < 0 && settings.log) {
            const { score: total } = await profiles.visible(target);
            const alert = await db.get('alerts', target);
            if (total <= settings.threshold && !(Date.parse(alert?.until) > Date.now())) {
                const sent = await ctx.discord.sendChannelMessage('log', {
                    group: { kind: 'alert', id: target },
                    text: 'Rufwarnung: <@' + target + '> hat ' + total + ' Punkte. Bitte prüfen.'
                });
                if (sent) await db.set('alerts', target, { userId: target, until: iso(Date.now() + 24 * hour) });
            }
        }
    }
    function watchList(value) {
        const watch = clean(value);
        check(
            watch.split(',').length <= 20 && watch.split(',').every((v) => v.trim().length <= 60),
            'Maximal 20 Spiele mit je 60 Zeichen.'
        );
        return watch;
    }
    async function squadIds(value, userId) {
        const ids = [...new Set(clean(value).split(/[ ,]+/).filter(Boolean))];
        check(
            ids.length <= 10 && ids.every((v) => /^\d{17,20}$/.test(v) && v !== userId),
            'Bitte maximal zehn fremde Discord-IDs eintragen.'
        );
        for (const member of ids) check(await ctx.members.get(member), 'Unbekanntes Mitglied.');
        return ids;
    }
    async function act(input, admin = false, moderate = false) {
        let { userId, name, action, id, game, start, target, invite } = input;
        const settings = await ctx.settings.get();
        const games = await active();
        let group = games.find((g) => g.id === id);
        const seat = (gameId) => db.set('seats', gameId + '_' + userId, { gameId, userId, name });
        if (action === 'leave' || action === 'close') {
            check(group, 'Diese Runde ist vorbei.');
            if (action === 'close') {
                check(group.host === userId || admin || moderate, 'Nur Spielleitung und Moderation dürfen schließen.', 403);
                await remove(group);
                if (group.host !== userId) await ctx.audit('group.close', userId, 'Fremde Runde beendet', id);
            } else {
                check(group.host !== userId, 'Du leitest die Runde. Beende sie über „Verwalten“ oder /runde verwalten.');
                await db.delete('seats', id + '_' + userId);
            }
            return action === 'close' ? 'Runde beendet.' : 'Runde verlassen.';
        }
        check(!(await db.get('bans', userId)), 'Du bist für die Spielersuche gesperrt.', 403);
        if (action === 'skipDate' || action === 'stopSeries') return series.change(input, games, remove);
        const response = await profiles.personal(input, admin);
        if (response) return response;
        if (action === 'feedback') return feedback({ userId, reason: input.reason, kind: input.kind });
        if (action === 'resolve' || action === 'deleteReport') {
            check(admin, 'Nur für die Moderation.', 403);
            if (action === 'deleteReport') {
                await db.delete('reports', id);
                await ctx.audit('group.deleteReport', userId, 'Meldung gelöscht', id);
                return 'Meldung gelöscht.';
            }
            await db.update('reports', id, { resolved: true });
            await ctx.audit('group.resolve', userId, 'Meldung erledigt', id);
            return 'Meldung erledigt.';
        }
        if (action === 'launch' || action === 'repeat') {
            const t =
                action === 'launch'
                    ? (await profiles.templates(userId)).find((t) => t.title === input.title)
                    : await db.get('templates', userId);
            check(t, 'Vorlage nicht gefunden.');
            return act({ ...t, action: 'create', userId, name, duration: input.duration || t.duration, invite, start });
        }
        if (action === 'role' || action === 'unrole') {
            check(
                settings.role && settings.role !== settings.modRole,
                'Bitte eine eigene Mitspieler-Rolle einrichten.'
            );
            const result =
                action === 'role'
                    ? await ctx.discord.addRole(userId, settings.role)
                    : await ctx.discord.removeRole(userId, settings.role);
            check(result.ok, result.reason);
            return 'Rolle aktualisiert.';
        }
        if (action === 'squad') {
            await db.set('squads', userId, { userId, ids: await squadIds(game, userId) });
            return 'Stammgruppe gespeichert.';
        }
        if (action === 'watch') {
            await db.set('watch', userId, { userId, game: watchList(game) });
            return 'Spielalarm gespeichert.';
        }
        if (action === 'saveProfile') {
            // Check every part first so a refused value saves nothing.
            const color = clean(input.color);
            check(!color || /^#?[0-9a-f]{6}$/i.test(color), 'Bitte eine Farbe als Hex-Code angeben.');
            const watch = watchList(input.watch);
            const ids = await squadIds(input.squad, userId);
            const preferences = validateAvailability(input.availability, check);
            await profiles.personal({ action: 'profile', userId, tags: input.tags, showStats: input.showStats, showTags: input.showTags });
            if (color) await profiles.personal({ action: 'color', userId, color });
            await db.set('watch', userId, { userId, game: watch });
            await db.set('squads', userId, { userId, ids });
            if (preferences === null) await db.delete('availability', userId);
            else if (preferences) await db.set('availability', userId, { userId, preferences });
            return 'Profil gespeichert.';
        }
        if (action === 'create') {
            const round = await roundInput(ctx, input, check);
            game = round.game;
            const now = Date.now();
            const weekly = input.series === undefined ? null : series.build(input.series, round, userId, name);
            const time = weekly ? Date.parse(weekly.dates[0].start) : startTime(start, now, input.timezone);
            check(time >= now - 60000 && time <= now + 30 * 24 * hour, 'Start innerhalb der nächsten 30 Tage wählen.');
            check(!games.some((g) => g.host === userId), 'Du leitest bereits eine Runde.');
            const last = await db.get('templates', userId);
            check(
                !last?.created || now - Date.parse(last.created) >= 60000,
                'Bitte warte eine Minute vor der nächsten Suche.',
                429
            );
            const key = weekly ? weekly.dates[0].id : randomUUID();
            if (weekly) {
                await db.set('series', userId, weekly);
                await series.sync();
            } else {
                await db.set('games', key, {
                    ...round,
                    host: userId,
                    planned: time > now,
                    start: iso(time),
                    end: iso(time + durations[round.duration] * 60000)
                });
                await seat(key);
                await count(db, userId, name, key, true, game);
            }
            await db.set('templates', userId, { userId, ...round, created: iso(now) });
            const squad = invite === true ? (await db.get('squads', userId))?.ids || [] : [];
            const recipients = new Set(squad);
            for (const w of await db.list('watch')) {
                if (
                    w.game
                        .toLowerCase()
                        .split(',')
                        .some((v) => v.trim() === game.toLowerCase())
                )
                    recipients.add(w.userId);
            }
            recipients.delete(userId);
            for (const recipient of recipients) {
                const text = name + ' sucht Mitspieler für ' + game + ' in der Spielersuche.';
                try {
                    const plan = await ctx.notifications?.send({
                        userId: recipient, sourceId: key, eventKey: 'invite', message: text, target: { type: 'game', id: key },
                        discord: true, expiresAt: iso(time + durations[round.duration] * 60000)
                    });
                    if (plan && !plan.immediate) continue;
                } catch {
                    ctx.log?.warn('Eine persönliche Einladung konnte nicht zugestellt werden.');
                    continue;
                }
                void sendDm(recipient, {
                    group: { kind: 'invite', id: key },
                    text
                });
            }
            return weekly ? 'Wöchentliche Serie angelegt.' : 'Runde erstellt.';
        }
        if (['up', 'down', 'rateUp', 'rateDown'].includes(action)) {
            if (!group) {
                const last = await db.get('history', id + '_' + userId);
                check(last && last.gameId === id && Date.parse(last.until) > Date.now(), 'Bewertungsfrist abgelaufen.');
                group = { ...last, id, start: iso(0) };
            }
            const score = action === 'up' || action === 'rateUp' ? 1 : -1;
            if (action === 'up' || action === 'down') {
                check(typeof target === 'string', 'Ungültiges Mitglied.');
                await vote(group, userId, target, score, settings);
                return 'Bewertung gespeichert.';
            }
            // A DM menu sends several players at once; already rated ones are skipped.
            const targets = Array.isArray(input.values) ? input.values : [];
            check(
                targets.length > 0 && targets.length <= 25 &&
                    targets.every((t) => t !== userId && group.players.some((p) => p.userId === t)),
                'Ungültiges Mitglied.'
            );
            let saved = 0;
            for (const t of targets) {
                if (await db.get('votes', id + '_' + userId + '_' + t)) continue;
                await vote(group, userId, t, score, settings);
                saved++;
            }
            const players = await unrated(id, userId, group.players);
            return {
                rating: { id, players },
                text: [
                    ratingHead(group.game),
                    saved + ' ' + (score > 0 ? 'positiv' : 'negativ') + ' bewertet.',
                    players.length ? 'Noch offen: ' + players.length + '.' : 'Danke, du hast alle Mitspieler bewertet.'
                ].join('\n')
            };
        }
        check(group, 'Diese Runde ist vorbei.');
        if (['voice', 'endVoice', 'kick', 'spotlight', 'extend'].includes(action)) {
            check(group.host === userId || ((admin || moderate) && action === 'kick'), 'Nur die Spielleitung darf das.', 403);
            if (action === 'kick') {
                check(
                    target !== group.host && group.players.some((p) => p.userId === target),
                    'Mitglied nicht gefunden.'
                );
                await db.delete('seats', id + '_' + target);
                if (group.host !== userId) await ctx.audit('group.kick', userId, 'Mitglied aus Runde entfernt', target);
                return 'Mitglied entfernt.';
            }
            if (action === 'spotlight') {
                check(!group.spotlight, 'Spotlight ist bereits aktiv.');
                const readyAt = await spotlightReadyAt(group, settings);
                if (readyAt) {
                    const minutes = Math.ceil((Date.parse(readyAt) - Date.now()) / 60000);
                    check(minutes <= 0, 'Spotlight ist in ' + minutes + ' Min. wieder verfügbar.', 429);
                }
                await db.update('games', id, { boostUntil: iso(Date.now() + hour) });
                return 'Spotlight für eine Stunde aktiviert.';
            }
            if (action === 'extend') {
                const duration = input.duration || '1h';
                check(['10m', '30m', '1h'].includes(duration), 'Ungültige Verlängerung.');
                await db.update('games', id, {
                    end: iso(Date.parse(group.end) + durations[duration] * 60000),
                    reminded: false
                });
                return 'Runde verlängert.';
            }
            check(settings.rooms, 'Private Räume sind ausgeschaltet.');
            await db.update('games', id, { voice: action === 'voice' });
            return 'Sprachraum aktualisiert.';
        }
        if (action === 'report')
            return feedback({
                userId,
                id,
                kind: 'Spielrunde',
                reason: group.game + ' (Leitung ' + (group.players.find((p) => p.userId === group.host)?.name || group.host) + ') ' + clean(input.reason)
            });
        check(action === 'join' && group.players.length < group.size, 'Kein freier Platz.');
        check(!group.players.some((p) => p.userId === userId), 'Du bist schon dabei.');
        await seat(id);
        await count(db, userId, name, id, false, group.game);
        return 'Du bist dabei.';
    }

    async function cleanup({ userId }) {
        for (const vote of await db.list('votes')) {
            if (vote.target === userId) await db.delete('votes', vote.id);
        }
        for (const squad of await db.list('squads')) {
            if (squad.ids.includes(userId))
                await db.update('squads', squad.id, { ids: squad.ids.filter((id) => id !== userId) });
        }
        for (const row of await db.list('history')) {
            if (row.players.some((p) => p.userId === userId))
                await db.update('history', row.id, { players: row.players.filter((p) => p.userId !== userId) });
        }
        await active();
    }
    ctx.hooks.on('member.deleted', (event) => serial(() => cleanup(event)));
    dashboard(ctx, serial, series.sync);
    require('./management').management(ctx, { check, serial, active, cleanup });
    const discord = require('./discord').discord(ctx, { check, active, profiles, act, ban, remove, feedback, spotlightReadyAt });
    ctx.discord.groups(
        (input) =>
            serial(async () => {
                if (input) return discord.handle(input);
                const settings = await ctx.settings.get();
                const member = memberLookup();
                const posts = await Promise.all((await active()).map(async (g) => post(g, settings, (await member(g.host))?.avatar)));
                if (settings.panel)
                    posts.push({
                        id: 'panel',
                        channel: settings.panel,
                        board: settings.board,
                        privateRooms: !!settings.rooms,
                        role: settings.role,
                        activeCount: posts.filter(p => !p.scheduled).length,
                        plannedCount: posts.filter(p => p.scheduled).length,
                        rooms: false,
                        members: [],
                        panel: (await profiles.presets()).map((p) => p.game),
                        text: 'Schnellsuche · Wähle dein Spiel'
                    });
                return posts;
            }),
        discord.commands
    );
    ctx.routes.get('/icons', { access: 'admin' }, () => require('./icons.json'));
    ctx.routes.get('/draft/:id', { access: 'member' }, async ({ params, user }) => {
        check(user.canCreateEvents, 'Du darfst keine Evententwürfe anlegen.', 403);
        const draft = await ctx.events.fromGame(user.id, params.id);
        check(draft, 'Nur die Spielleitung kann diese Runde als Event übernehmen.', 403);
        return draft;
    });
    ctx.routes.get('/members', { access: 'member' }, async ({ query, user }) => {
        const matches = await ctx.members.search(clean(query.q));
        return matches.filter(member => member.id !== user.id);
    });
    ctx.routes.get('/board', { access: 'member' }, ({ user }) =>
        serial(async () => {
            const settings = await ctx.settings.get();
            const member = memberLookup();
            const named = (rows) => Promise.all(rows.map(async (row) => {
                const found = await member(row.userId);
                return { ...row, name: found?.name || 'Unbekanntes Mitglied', avatar: found?.avatar || '' };
            }));
            const images = await ctx.media.list();
            const byId = new Map(images.map(image => [image.id, image]));
            const games = await Promise.all((await active()).map(async (g) => ({
                ...g,
                cover: byId.get(g.coverId),
                banner: byId.get(g.bannerId),
                ...describe(g),
                vacancy: vacancy(g.players.length, g.size),
                players: await Promise.all(g.players.map(async (p) => ({ ...p, avatar: (await member(p.userId))?.avatar || '' })))
            })));
            const squad = (await db.get('squads', user.id))?.ids || [];
            const history = await Promise.all((await db.list('history'))
                .filter((r) => r.userId === user.id && Date.parse(r.until) > Date.now())
                .sort((a, b) => b.until.localeCompare(a.until))
                .map(async (r) => ({
                    ...r,
                    players: await Promise.all(r.players.filter((p) => p.userId !== user.id).map(async (p) => ({
                        ...p,
                        avatar: (await member(p.userId))?.avatar || '',
                        vote: (await db.get('votes', r.gameId + '_' + user.id + '_' + p.userId))?.score ?? null
                    })))
                })));
            return {
                games,
                images,
                canModerateGames: user.canModerateGames === true,
                canCreateEvents: user.canCreateEvents === true,
                canSubmitEvents: user.canSubmitEvents === true,
                recentRounds: (await db.list('eventSources')).filter(item => item.userId === user.id && Date.parse(item.until) > Date.now())
                    .sort((a, b) => b.until.localeCompare(a.until)).map(({ id, game }) => ({ id, game })),
                spotlightReadyAt: await spotlightReadyAt(games.find((g) => g.host === user.id), settings),
                template: await db.get('templates', user.id),
                templates: await profiles.templates(user.id),
                presets: await profiles.presets(),
                shopHosts: user.isAdmin ? shopHosts : undefined,
                profile: await profiles.preferences(user.id),
                ...(await matches(ctx, user.id)),
                series: await series.forHost(user.id),
                summary: await profiles.visible(user.id, true),
                history,
                rankings: await rankings(db, id => ctx.members.get(id)),
                squad,
                squadMembers: await Promise.all(squad.map(async id => (await ctx.members.get(id)) || { id, name: 'Unbekanntes Mitglied' })),
                watch: (await db.get('watch', user.id))?.game || '',
                role: !!settings.role,
                rooms: !!settings.rooms,
                reports: true,
                colors: Object.entries(colors).map(([name, hex]) => ({ name, hex: '#' + hex })),
                platforms: TAG_PLATFORMS,
                bans: user.isAdmin ? await named(await db.list('bans')) : [],
                inbox: user.isAdmin ? await named(await db.list('reports')) : []
            };
        })
    );
    ctx.routes.post('/play', { access: 'member' }, ({ body, user }) =>
        serial(() => act({ ...body, userId: user.id, name: user.name, timezone: undefined }, user.isAdmin, user.canModerateGames === true))
    );
    ctx.routes.post('/ban', { access: 'admin' }, ({ body, user }) => serial(() => ban(body, user)));
    async function ban(body, user) {
        const target = body.target;
        check(typeof target === 'string' && /^\d{17,20}$/.test(target), 'Ungültige Discord-ID.');
        if (body.remove === true) await db.delete('bans', target);
        else {
            await db.set('bans', target, {
                userId: target,
                reason: clean(body.reason).slice(0, 200),
                created: iso(Date.now()),
                by: user.userId || user.id
            });
            for (const g of await active()) {
                if (g.host === target) await remove(g);
                else await db.delete('seats', g.id + '_' + target);
            }
        }
        await ctx.audit(
            body.remove === true ? 'group.unban' : 'group.ban',
            user.userId || user.id,
            'Spielsperre geändert',
            target
        );
        if ((await ctx.settings.get()).log)
            await ctx.discord.sendChannelMessage('log', {
                text: user.name + (body.remove === true ? ' entsperrt ' : ' sperrt ') + target
            });
        return 'Sperrliste geändert.';
    }
};
