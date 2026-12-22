const { bracket, descendants } = require('./bracket');

function present(source, row) {
    const { seeds, revision, published, results } = row;
    return { id: source.id, title: source.title, manage: source.manage, seeds, revision, published, ...bracket(seeds, results) };
}

exports.register = function register(ctx) {
    const member = { access: 'member' };
    let tail = Promise.resolve();
    function serial(fn) {
        const result = tail.then(fn);
        tail = result.catch(() => {});
        return result;
    }

    async function managed(user, eventId) {
        const [source] = await ctx.events.teams(user, eventId);
        if (!eventId || source?.id !== eventId || !source.manage) throw ctx.httpError(403, 'Keine Berechtigung für dieses Turnier.');
        return source;
    }

    async function load(source, revision) {
        const row = await ctx.data.get('brackets', source.id);
        if (!row || row.revision !== revision) throw ctx.httpError(409, 'Das Turnier wurde geändert. Bitte lade es neu.');
        return row;
    }

    async function save(source, row, user, action, summary) {
        const { seeds, results, published, revision } = row;
        const saved = await ctx.data.set('brackets', source.id, { seeds, results, published, revision: revision + 1 });
        await ctx.audit(action, user.id, summary, source.id);
        return present(source, saved);
    }

    ctx.routes.get('/', member, async ({ user }) => {
        const available = await ctx.events.teams(user);
        const stored = new Map((await ctx.data.list('brackets')).map(row => [row.id, row]));
        const sources = [], tournaments = [];
        for (const source of available) {
            const row = stored.get(source.id);
            if (!row && source.manage && source.teams.length >= 2) sources.push(source);
            if (row && (source.manage || row.published)) tournaments.push(present(source, row));
        }
        return { sources, tournaments };
    });

    ctx.routes.post('/', member, ({ user, body }) => serial(async () => {
        const source = await managed(user, body.eventId);
        if (await ctx.data.get('brackets', source.id)) throw ctx.httpError(409, 'Für dieses Event gibt es bereits ein Turnier.');
        const confirmed = new Map(source.teams.map(team => [team.id, team]));
        const ids = body.seeds;
        if (!Array.isArray(ids) || ids.length < 2 || ids.length > 32 || ids.length !== confirmed.size
            || new Set(ids).size !== ids.length || ids.some(id => !confirmed.has(id))) {
            throw ctx.httpError(400, 'Prüfe die Setzliste. Alle bestätigten Teams müssen genau einmal vorkommen.');
        }
        const seeds = ids.map(id => confirmed.get(id));
        return save(source, { seeds, results: {}, published: false, revision: 0 }, user, 'created', 'Turnier mit ' + seeds.length + ' Teams erstellt');
    }));

    ctx.routes.put('/:id/results', member, ({ user, params, body }) => serial(async () => {
        const source = await managed(user, params.id);
        const row = await load(source, body.revision);
        const game = present(source, row);
        const match = game.rounds.flat().find(item => item.id === body.match);
        if (!match?.a || !match.b || ![match.a, match.b].includes(body.winner)) {
            throw ctx.httpError(400, 'Die Begegnung oder das gewählte Team ist ungültig.');
        }
        if (match.winner === body.winner) return game;
        const reset = descendants(game.rounds, match.id);
        if (reset.length && body.confirm !== true) return { confirmReset: reset };
        for (const id of reset) delete row.results[id];
        row.results[match.id] = body.winner;
        row.published = false;
        return save(source, row, user, 'result', 'Begegnung ' + match.id + ' gewertet, zurückgesetzt: ' + reset.length);
    }));

    ctx.routes.put('/:id/publish', member, ({ user, params, body }) => serial(async () => {
        const source = await managed(user, params.id);
        const row = await load(source, body.revision);
        if (typeof body.published !== 'boolean') throw ctx.httpError(400, 'Wähle die Sichtbarkeit aus.');
        row.published = body.published;
        return save(source, row, user, 'visibility', row.published ? 'Ergebnisse freigegeben' : 'Freigabe zurückgenommen');
    }));
};
