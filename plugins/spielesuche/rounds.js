/** Shared optional fields for public presets, personal drafts and live games. */
const { validate, clean } = require('./game');
const styles = ['Casual', 'Competitive', 'Anfänger'];
const fields = ['language', 'style', 'coverId', 'bannerId'];

async function roundInput(ctx, input, check, previous = {}) {
    const round = validate(input, check);
    for (const key of fields) {
        const value = input[key] === undefined ? previous[key] : input[key];
        if (value === undefined || value === '') continue;
        if (key === 'language') {
            check(clean(value) && clean(value).length <= 30, 'Bitte gib eine Sprache mit bis zu 30 Zeichen an.');
            round.language = clean(value);
        } else if (key === 'style') {
            check(styles.includes(value), 'Bitte wähle einen gültigen Spielstil.');
            round.style = value;
        } else {
            round[key] = value;
        }
    }
    if (round.coverId !== undefined || round.bannerId !== undefined) {
        const images = await ctx.media.list();
        for (const id of [round.coverId, round.bannerId]) {
            check(id === undefined || images.some(image => image.id === id), 'Dieses Bild ist nicht freigegeben.');
        }
    }
    return round;
}

function dashboard(ctx, serial, sync) {
    const db = ctx.data;
    ctx.surfaces.dashboard({
        id: 'rounds', title: 'Offene Spielrunden', access: 'member', page: 'open',
        provide: ({ userId }) => serial(async () => {
            if (await db.get('bans', userId)) return null;
            await sync();
            const [games, seats] = await Promise.all([db.list('games'), db.list('seats')]);
            const players = new Map();
            for (const seat of seats) {
                if (!players.has(seat.gameId)) players.set(seat.gameId, new Set());
                players.get(seat.gameId).add(seat.userId);
            }
            const rows = games.filter(game => {
                const ids = players.get(game.id);
                return Date.parse(game.end) > Date.now() && ids?.has(game.host) && !ids.has(userId) && ids.size < game.size;
            }).sort((a, b) => a.start.localeCompare(b.start));
            if (!rows.length) return null;
            return { text: rows.length === 1 ? 'Eine Runde sucht Mitspieler.' : rows.length + ' Runden suchen Mitspieler.',
                items: rows.slice(0, 5).map(game => [game.game, game.platform, game.language, game.style,
                    players.get(game.id).size + '/' + game.size].filter(Boolean).join(' · ').slice(0, 160)) };
        })
    });
    ctx.surfaces.dashboard({
        id: 'squad', title: 'Stammgruppe', access: 'member', page: 'squad',
        provide: async ({ userId }) => {
            const count = (await db.get('squads', userId))?.ids?.length;
            if (!count || await db.get('bans', userId)) return null;
            return { text: 'Plane eine Runde mit deiner Stammgruppe und lade sie beim Start ein.' };
        }
    });
}

module.exports = { dashboard, roundInput };
