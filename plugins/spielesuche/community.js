async function rate(db, group, userId, target, score) {
    const key = group.id + '_' + userId + '_' + target;
    if (
        userId === target ||
        Date.parse(group.start) > Date.now() ||
        ![userId, target].every((id) => group.players.some((p) => p.userId === id)) ||
        (await db.get('votes', key))
    )
        throw new Error('Bewertung nicht möglich.');
    await db.set('votes', key, { userId, target, score });
}

async function count(db, userId, name, gameId, host, game) {
    const old = await db.get('stats', userId);
    const recent = Array.isArray(old?.recent) ? old.recent : [];
    if (recent.includes(gameId)) return;
    const favorites = Array.isArray(old?.favorites) ? old.favorites.filter(item => item?.game) : [];
    const item = favorites.find((entry) => entry.game === game);
    if (item) item.count++;
    else favorites.push({ game, count: 1 });
    await db.set('stats', userId, {
        userId,
        name,
        last: new Date().toISOString(),
        favorites: favorites.sort((a, b) => b.count - a.count).slice(0, 30),
        recent: [gameId, ...recent].slice(0, 40),
        hosted: (old?.hosted || 0) + Number(host),
        joined: (old?.joined || 0) + Number(!host)
    });
}

async function rankings(db, getMember) {
    const scores = new Map();
    for (const { target, score } of await db.list('votes')) scores.set(target, (scores.get(target) || 0) + score);
    const stats = (await db.list('stats')).map(({ userId, name, hosted, joined }) => ({
        userId, name,
        hosted,
        joined,
        score: scores.get(userId) || 0
    }));
    const tables = ['hosted', 'joined', 'score'].map((key) =>
        stats
            .slice()
            .sort((a, b) => b[key] - a[key])
            .filter((row) => row[key] > 0)
            .slice(0, 10)
            .map(row => ({ id: row.userId, name: row.name, value: row[key] }))
    );
    if (getMember) {
        const ids = [...new Set(tables.flat().map(row => row.id))];
        const avatars = new Map(await Promise.all(ids.map(async id => [id, (await getMember(id))?.avatar || ''])));
        for (const row of tables.flat()) row.avatar = avatars.get(row.id);
    }
    return tables;
}
module.exports = { rate, count, rankings };
