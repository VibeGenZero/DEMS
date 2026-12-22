const collections = [
    'seats',
    'stats',
    'alerts',
    'spotlights',
    'votes',
    'squads',
    'history',
    'library',
    'series',
    'eventSources',
    'availability',
    'templates',
    'watch',
    'profiles',
    'reports',
    'bans'
];

function summary(rows) {
    const counts = (field) => {
        const tally = new Map();
        for (const r of rows) {
            const key = r[field] || 'Ohne Angabe';
            tally.set(key, (tally.get(key) || 0) + 1);
        }
        return [...tally].sort((a, b) => b[1] - a[1]).slice(0, 10);
    };
    return {
        total: rows.length,
        maximum: rows.reduce((n, r) => Math.max(n, r.players), 0),
        average: rows.length ? (rows.reduce((n, r) => n + r.players, 0) / rows.length).toFixed(1) : '0',
        games: counts('game'),
        platforms: counts('platform'),
        hours: counts('hour')
    };
}

function management(ctx, { check, serial, active, cleanup }) {
    const db = ctx.data;
    const targetId = (body) => {
        check(typeof body.target === 'string' && /^\d{17,20}$/.test(body.target), 'Bitte eine Discord-ID angeben.');
        return body.target;
    };
    async function records(userId) {
        const data = {};
        for (const key of collections) data[key] = (await db.list(key)).filter((row) => row.userId === userId);
        data.games = (await db.list('games')).filter((row) => row.host === userId);
        return data;
    }
    ctx.routes.get('/statistics', { access: 'admin' }, async ({ query }) => {
        const days = Number(query.days || 30);
        check([7, 30, 90].includes(days), 'Zeitraum ungültig.');
        const cutoff = Date.now() - days * 86400000;
        const closed = (await db.list('metrics')).filter((r) => Date.parse(r.start) >= cutoff);
        const live = await serial(active);
        return summary([...closed, ...live.filter((r) => Date.parse(r.start) >= cutoff).map(metrics)]);
    });
    ctx.routes.post('/export', { access: 'admin', password: true }, ({ body, user }) =>
        serial(async () => {
            const target = targetId(body);
            const data = await records(target);
            await ctx.audit('group.export', user.id, 'Daten der Spielersuche exportiert', target);
            return data;
        })
    );
    ctx.routes.post('/erase', { access: 'admin', password: true }, ({ body, user }) =>
        serial(async () => {
            const target = targetId(body);
            for (const [key, rows] of Object.entries(await records(target))) {
                if (key === 'games') continue;
                for (const row of rows) await db.delete(key, row.id);
            }
            await cleanup({ userId: target });
            await ctx.audit('group.erase', user.id, 'Daten der Spielersuche gelöscht', target);
            return 'Daten der Spielersuche gelöscht.';
        })
    );
}

function metrics(group) {
    return {
        start: group.start,
        hour: group.start.slice(11, 13),
        game: group.game,
        platform: group.platform || '',
        players: group.players.length
    };
}
module.exports = { management, metrics };
