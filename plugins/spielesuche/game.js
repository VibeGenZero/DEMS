const defaults = require('./presets.json');
const { describe, vacancy } = require('./labels');
const hour = 3600000;
const durations = { '10m': 10, '20m': 20, '30m': 30, '1h': 60, '3h': 180, '24h': 1440 };
const shops = new Set([
    'epicgames.com',
    'gog.com',
    'store.steampowered.com',
    'instant-gaming.com',
    'mmoga.de',
    ...defaults.map((p) => new URL(p.shop).hostname)
]);
const clean = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');
const iso = (ms) => new Date(ms).toISOString();

function validate(input, check) {
    const { size = 4, duration = '3h', voice = true } = input;
    const game = clean(input.game),
        platform = clean(input.platform),
        shop = clean(input.shop),
        note = clean(input.note);
    check(
        game && game.length <= 60 && platform.length <= 50 && note.length <= 200,
        'Spiel, Plattform oder Kommentar ungültig.'
    );
    check(Number.isInteger(size) && size >= 2 && size <= 50, 'Bitte 2 bis 50 Plätze wählen.');
    check(typeof duration === 'string' && Object.hasOwn(durations, duration), 'Bitte eine gültige Laufzeit wählen.');
    if (shop) {
        let url;
        try {
            url = new URL(shop);
        } catch {
            /* refused below */
        }
        check(
            shop.length <= 400 &&
                url?.protocol === 'https:' &&
                !url.username &&
                !url.password &&
                [...shops].some((host) => url.hostname === host || url.hostname.endsWith('.' + host)),
            'Bitte einen HTTPS-Link zu einem unterstützten Spieleshop verwenden.'
        );
    }
    return { game, size, platform, note, shop: shop ? new URL(shop).href : '', duration, voice: voice === true };
}

function startTime(start, now, timezone = 'Europe/Berlin') {
    if (!start) return now;
    const offset = /^\+(\d+)(h|m)$/.exec(start);
    if (offset) return now + Number(offset[1]) * (offset[2] === 'h' ? hour : 60000);
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) {
        const clock = new Intl.DateTimeFormat('de-DE', { timeZone: timezone, hour: '2-digit', minute: '2-digit' });
        for (let t = Math.floor(now / 60000) * 60000 + 60000; t <= now + 26 * hour; t += 60000) {
            if (clock.format(t) === start) return t;
        }
    }
    return Date.parse(start);
}

// Only Discord CDN avatars can be shown as a thumbnail in a public post.
const discordAvatar = (url) => (typeof url === 'string' && /^https:\/\/cdn\.discordapp\.com\//.test(url) ? url : '');

function post(g, settings, hostAvatar = '') {
    const scheduled = Date.parse(g.start) > Date.now();
    const host = g.players.find((p) => p.userId === g.host);
    const stamp = (time) => '<t:' + Math.floor(Date.parse(time) / 1000) + ':f>';
    return {
        ...describe(g),
        count: g.players.length,
        vacancy: vacancy(g.players.length, g.size),
        hostAvatar: discordAvatar(hostAvatar),
        id: g.id,
        channel: settings.board || '',
        rooms: !!settings.rooms && !scheduled,
        voice: g.voice !== false,
        report: true,
        pingRole: settings.ping && settings.role ? settings.role : null,
        names: Object.fromEntries(g.players.map((p) => [p.userId, p.name])),
        members: g.players.map((p) => p.userId),
        spotlight: g.spotlight,
        color: parseInt((host.color || '#1ABC9C').slice(1), 16),
        scheduled,
        host: g.host,
        game: g.game,
        category: settings.category,
        chatGrace: Number(settings.chatGrace || 5),
        size: g.size,
        start: g.start,
        end: g.end,
        platform: g.platform,
        note: g.note,
        tags: Object.fromEntries(g.players.filter(p => p.tags).map(p => [p.userId, p.tags])),
        stats: host.stats,
        shop: g.shop,
        ai: settings.funAi === true,
        text: [
            g.spotlight ? 'Spotlight' : '',
            g.game + (g.platform ? ' · ' + g.platform : '') + ' · ' + g.players.length + '/' + g.size,
            (scheduled ? 'Voranmeldung · ' : '') + stamp(g.start) + ' bis ' + stamp(g.end),
            g.note,
            'Leitung: ' +
                host.name +
                (host.stats ? ' · ' + host.stats.hosted + ' Suchen · ' + host.stats.joined + ' Teilnahmen' : ''),
            g.players.map((p) => p.name + (p.tags ? ' (' + p.tags + ')' : '')).join(', ')
        ]
            .filter(Boolean)
            .join('\n')
            .slice(0, 4000)
    };
}
module.exports = { clean, hour, iso, validate, startTime, post, durations, defaults, discordAvatar, shopHosts: [...shops] };
