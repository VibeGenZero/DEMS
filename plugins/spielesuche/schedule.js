/** The durable queue contains only remaining dates. Only its head opens for joining. */
const { randomUUID } = require('node:crypto');
const { durations, hour, iso } = require('./game');
const { count } = require('./community');

const day = 24 * hour;
const offsetDay = (date, offset) => iso(Date.parse(date + 'T00:00:00Z') + offset * day).slice(0, 10);

// Keep incomplete imports for repair, but never let one host block everyone's board.
function usable(series) {
    return typeof series?.userId === 'string' && series.userId.length > 0 && !series.userId.includes('/')
        && typeof series.round?.game === 'string' && Array.isArray(series.dates) && series.dates.length > 0
        && series.dates.every(date => typeof date?.id === 'string' && /^[a-zA-Z0-9_-]{1,90}$/.test(date.id)
            && typeof date.start === 'string' && typeof date.end === 'string' && Date.parse(date.end) > Date.parse(date.start));
}

function validZone(zone) {
    if (typeof zone !== 'string' || zone.length > 64 || !/^[a-zA-Z][\w+./-]*$/.test(zone)) return false;
    try {
        new Intl.DateTimeFormat('de', { timeZone: zone });
        return true;
    } catch { return false; }
}

function schedule(ctx, check) {
    const db = ctx.data;

    function build(input, round, userId, name) {
        const { count: weeks, localStart, zone } = input || {};
        check(Number.isInteger(weeks) && weeks >= 2 && weeks <= 12, 'Wähle 2 bis 12 wöchentliche Termine.');
        check(validZone(zone), 'Bitte wähle eine gültige Zeitzone.');
        check(ctx.calendar.fromLocal(localStart, zone), 'Wähle eine gültige Startzeit in dieser Zeitzone.');
        const key = randomUUID().replaceAll('-', '').slice(0, 24);
        const dates = [];
        for (let week = 0; week < weeks; week++) {
            const date = offsetDay(localStart.slice(0, 10), week * 7);
            const start = ctx.calendar.fromLocal(date + localStart.slice(10), zone);
            check(start, 'Ein Termin fällt in die Zeitumstellung. Wähle eine andere Uhrzeit.');
            dates.push({ id: key + '-' + date, start, end: iso(Date.parse(start) + durations[round.duration] * 60000) });
        }
        check(Date.parse(dates[0].start) > Date.now(), 'Der erste Termin muss in der Zukunft liegen.');
        return { userId, name, round, zone, dates };
    }

    async function keep(series, dates) {
        if (dates.length) await db.set('series', series.userId, { ...series, dates });
        else await db.delete('series', series.userId);
    }

    async function consume(game) {
        if (!game.weekly) return;
        const series = await db.get('series', game.host);
        if (usable(series) && series.dates[0].id === game.id) await keep(series, series.dates.slice(1));
    }

    async function sync() {
        for (const series of await db.list('series')) {
            if (!usable(series)) continue;
            const { userId, name, round } = series;
            if (await db.get('bans', userId)) {
                await db.delete('series', userId);
                continue;
            }
            const game = await db.get('games', series.dates[0].id);
            if (game && Date.parse(game.end) > Date.now()) continue;
            // Do not generate any missed rounds (or notices) after downtime.
            const remaining = series.dates.filter(date => Date.parse(date.end) > Date.now());
            if (remaining.length !== series.dates.length) await keep(series, remaining);
            if (!remaining.length) continue;
            const { id, start, end } = remaining[0];
            // Replaying an interrupted write reuses all three keys.
            await db.set('seats', id + '_' + userId, { gameId: id, userId, name });
            await count(db, userId, name, id, true, round.game);
            await db.set('games', id, { ...round, host: userId, weekly: true, planned: true, start, end });
        }
    }

    async function change({ userId, id, action }, games, remove) {
        const series = await db.get('series', userId);
        const target = usable(series) && series.dates.find(row => row.id === id);
        check(target, 'Dieser Termin gehört nicht zu deiner Serie.', 403);
        const current = games.find(game => game.id === series.dates[0].id && game.host === userId);
        const stop = action === 'stopSeries';
        if (stop) {
            check(target.id === current?.id, 'Der aktuelle Termin hat sich geändert. Bitte aktualisieren.', 409);
            await db.delete('series', userId);
        } else {
            check(Date.parse(target.start) > Date.now(), 'Diese Runde hat bereits begonnen.');
            await keep(series, series.dates.filter(date => date.id !== id));
        }
        if (current?.id === id && Date.parse(current.start) > Date.now()) await remove(current, true);
        return stop ? 'Künftige Termine beendet.' : 'Termin ausgelassen.';
    }

    async function forHost(userId) {
        const series = await db.get('series', userId);
        return usable(series) ? { dates: series.dates, zone: series.zone, game: series.round.game } : null;
    }
    return { build, change, consume, forHost, sync };
}

module.exports = { schedule, validZone, offsetDay };
