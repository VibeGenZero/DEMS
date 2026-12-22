/** A separate opt-in. The board projects only a reason, never another person's time windows. */
const { validZone, offsetDay } = require('./schedule');
const { clean, hour, iso } = require('./game');

const minute = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const clock = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const week = 7 * 1440;

function validateAvailability(input, check) {
    if (input === null || input === undefined) return input;
    const { zone, windows } = input;
    check(validZone(zone), 'Bitte wähle eine gültige Zeitzone.');
    check(Array.isArray(windows) && windows.length > 0 && windows.length <= 10, 'Wähle 1 bis 10 Zeitfenster.');
    const intervals = [];
    const validated = windows.map(row => {
        const { day, from, to } = row || {};
        check(Number.isInteger(day) && day >= 1 && day <= 7 && clock(from) && clock(to) && from !== to,
            'Bitte prüfe Wochentag und Uhrzeiten deiner Zeitfenster.');
        const start = (day - 1) * 1440 + minute(from);
        const end = start + (minute(to) - minute(from) + 1440) % 1440;
        check(!intervals.some(([a, b]) => [-week, 0, week].some(d => start < b + d && end > a + d)),
            'Deine Zeitfenster überschneiden sich.');
        intervals.push([start, end]);
        return { day, from, to };
    });
    function list(values) {
        check(Array.isArray(values) && values.length > 0 && values.length <= 10 &&
            values.every(value => clean(value) && value.length <= 60 && !value.includes(',')),
        'Gib für Spiele, Plattformen und Sprachen jeweils 1 bis 10 Werte mit höchstens 60 Zeichen ein.');
        return [...new Set(values.map(clean))];
    }
    return { zone, windows: validated, games: list(input.games), platforms: list(input.platforms), languages: list(input.languages) };
}

// Use real, local dates in both zones over the next fortnight. DST gaps do not imply availability.
function intervals(calendar, profile, now) {
    const today = iso(now).slice(0, 10);
    const result = [];
    for (let index = -2; index < 16; index++) {
        const date = offsetDay(today, index);
        const weekday = new Date(date).getUTCDay() || 7;
        for (const { day, from, to } of profile.windows) {
            if (weekday !== day) continue;
            const start = Date.parse(calendar.fromLocal(date + 'T' + from, profile.zone));
            const end = Date.parse(calendar.fromLocal(offsetDay(date, to < from ? 1 : 0) + 'T' + to, profile.zone));
            if (start < end && end > now && start < now + 14 * 24 * hour) result.push([start, end]);
        }
    }
    return result;
}

const common = (mine, theirs) => mine.find(value => theirs.some(other => value.toLowerCase() === other.toLowerCase()));

async function matches(ctx, userId) {
    const db = ctx.data;
    const availability = (await db.get('availability', userId))?.preferences || null;
    const suggestions = [];
    if (!availability || await db.get('bans', userId)) return { availability, suggestions };
    const now = Date.now();
    const mine = intervals(ctx.calendar, availability, now);
    for (const id of await ctx.members.contacts(userId)) {
        const peer = (await db.get('availability', id))?.preferences;
        if (!peer || await db.get('bans', id)) continue;
        const game = common(availability.games, peer.games);
        const platform = common(availability.platforms, peer.platforms);
        const language = common(availability.languages, peer.languages);
        if (!game || !platform || !language) continue;
        const overlap = intervals(ctx.calendar, peer, now).some(([a, b]) => mine.some(([start, end]) => start < b && end > a));
        if (!overlap) continue;
        const member = await ctx.members.get(id);
        if (member) suggestions.push({ name: member.name, game, platform, language });
        if (suggestions.length >= 10) break;
    }
    return { availability, suggestions };
}

module.exports = { matches, validateAvailability };
