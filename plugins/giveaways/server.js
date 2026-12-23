const { randomInt, randomUUID } = require('node:crypto');

const now = () => new Date().toISOString();
const text = value => typeof value === 'string' ? value.trim() : '';
const eligible = (row, user) => !row.role || Boolean(user.roles?.includes(row.role));

/** Draw without replacement. Only opaque entry keys are retained in the frozen roster. */
function choose(entries, count, random) {
    const pool = [...entries];
    const winners = [];
    while (pool.length && winners.length < count) {
        const index = random(pool.length);
        winners.push(pool[index]);
        pool[index] = pool[pool.length - 1];
        pool.pop();
    }
    return winners;
}

exports.register = function register(ctx, random = randomInt) {
    ctx.surfaces.navigation({ id: 'list', access: 'member', title: 'Gewinnspiele', icon: 'bi-gift' });
    const member = { access: 'member' }, admin = { access: 'admin' };
    let tail = Promise.resolve();
    function serial(fn) {
        const result = tail.then(fn);
        tail = result.catch(() => {});
        return result;
    }

    async function freeze(row, entries) {
        const fields = { status: 'ended', frozen: entries.map(entry => entry.id), endedAt: now() };
        return ctx.data.update('giveaways', row.id, fields);
    }

    async function read(id) {
        const row = await ctx.data.get('giveaways', id);
        if (!row) throw ctx.httpError(404, 'Gewinnspiel nicht gefunden.');
        const entries = await ctx.data.where('entries', 'giveawayId', '==', id);
        if (row.status === 'active' && Date.parse(row.until) <= Date.now()) return { row: await freeze(row, entries), entries };
        return { row, entries };
    }

    async function view(row, user, entries) {
        const { id, title, rules, until, count, status, published, drawnAt, endedAt } = row;
        const joined = entries.some(entry => entry.userId === user.id);
        const info = {
            id, title, rules, until, count, status, published, drawnAt, endedAt, joined,
            roleRequired: Boolean(row.role), eligible: eligible(row, user), participants: row.frozen?.length ?? entries.length
        };
        if (status === 'drawn' && (published || user.isAdmin)) {
            const names = [];
            for (const ticket of row.winners) {
                const entry = entries.find(item => item.id === ticket);
                const winner = entry && await ctx.members.get(entry.userId);
                if (winner) names.push(winner.name || 'Mitglied');
            }
            info.winners = names;
        }
        if (user.isAdmin && row.noticeFailures) info.noticeFailures = row.noticeFailures.length;
        return info;
    }

    ctx.routes.get('/', member, ({ user }) => serial(async () => {
        const settings = user.isAdmin ? await ctx.settings.get() : {};
        const giveaways = [];
        const groups = new Map();
        for (const entry of await ctx.data.list('entries')) {
            if (!groups.has(entry.giveawayId)) groups.set(entry.giveawayId, []);
            groups.get(entry.giveawayId).push(entry);
        }
        for (let row of await ctx.data.list('giveaways')) {
            if (!user.isAdmin && row.status === 'draft') continue;
            const entries = groups.get(row.id) || [];
            if (row.status === 'active' && Date.parse(row.until) <= Date.now()) row = await freeze(row, entries);
            giveaways.push(await view(row, user, entries));
        }
        return { giveaways, zone: ctx.calendar.zone(), roleConfigured: Boolean(settings.requiredRole), notify: settings.notifyWinners === true };
    }));

    ctx.routes.post('/', admin, ({ user, body }) => serial(async () => {
        const title = text(body.title), rules = text(body.rules);
        if (!title || title.length > 100 || !rules || rules.length > 1500) throw ctx.httpError(400, 'Prüfe Titel und Teilnahmebedingungen.');
        const until = ctx.calendar.fromLocal(body.until);
        if (!until || Date.parse(until) <= Date.now()) throw ctx.httpError(400, 'Die Frist muss in der Zukunft liegen.');
        const count = body.count;
        if (!Number.isInteger(count) || count < 1 || count > 50) throw ctx.httpError(400, 'Wähle eine Anzahl zwischen 1 und 50.');
        if (typeof body.requireRole !== 'boolean') throw ctx.httpError(400, 'Wähle die Rollenbedingung aus.');
        const role = body.requireRole ? (await ctx.settings.get()).requiredRole : '';
        if (body.requireRole && !role) throw ctx.httpError(400, 'Lege zuerst die erforderliche Rolle in den Plugin-Einstellungen fest.');
        const row = await ctx.data.add('giveaways', { title, rules, until, count, role, status: 'draft', published: false });
        await ctx.audit('created', user.id, 'Gewinnspiel als Entwurf angelegt', row.id);
        return view(row, user, []);
    }));

    async function participate({ params, user }, join) {
        const { row, entries } = await read(params.id);
        if (row.status !== 'active') throw ctx.httpError(409, 'Das Gewinnspiel ist nicht aktiv.');
        const entry = entries.find(item => item.userId === user.id);
        if (join && !eligible(row, user)) throw ctx.httpError(403, 'Dir fehlt die erforderliche Rolle.');
        if (join && !entry) {
            await ctx.data.set('entries', randomUUID(), { giveawayId: row.id, userId: user.id, joinedAt: now() });
        }
        if (!join && entry) await ctx.data.delete('entries', entry.id);
        return { joined: join };
    }
    ctx.routes.post('/:id/entry', member, request => serial(() => participate(request, true)));
    ctx.routes.delete('/:id/entry', member, request => serial(() => participate(request, false)));

    async function publish(row, user) {
        if (row.status !== 'drawn') throw ctx.httpError(409, 'Zuerst muss die Ziehung stattfinden.');
        const notify = (await ctx.settings.get()).notifyWinners === true;
        if (!row.published) {
            row = await ctx.data.update('giveaways', row.id, { published: true, noticeFailures: notify ? row.winners : [] });
            await ctx.audit('published', user.id, 'Ergebnis des Gewinnspiels freigegeben', row.id);
        }
        if (!notify || !Array.isArray(row.noticeFailures) || !row.noticeFailures.length) return row;
        const pending = [];
        for (const ticket of row.noticeFailures) {
            const entry = await ctx.data.get('entries', ticket);
            if (!entry || entry.giveawayId !== row.id) continue;
            try {
                await ctx.notifications.send({
                    userId: entry.userId, sourceId: row.id, eventKey: 'winner', target: { type: 'plugin' },
                    message: 'Glückwunsch! Du hast beim Gewinnspiel „' + row.title + '“ gewonnen.'
                });
            } catch {
                pending.push(ticket);
                ctx.log.warn('A giveaway notification could not be queued.');
            }
        }
        return ctx.data.update('giveaways', row.id, { noticeFailures: pending });
    }

    ctx.routes.post('/:id/manage', admin, ({ params, body, user }) => serial(async () => {
        let { row, entries } = await read(params.id);
        switch (body.command) {
        case 'start':
            if (row.status !== 'draft' || Date.parse(row.until) <= Date.now()) throw ctx.httpError(409, 'Prüfe den Entwurf und die Frist.');
            row = await ctx.data.update('giveaways', row.id, { status: 'active' });
            await ctx.audit('started', user.id, 'Gewinnspiel gestartet', row.id);
            break;
        case 'end':
            if (row.status !== 'active') throw ctx.httpError(409, 'Das Gewinnspiel ist nicht aktiv.');
            row = await freeze(row, entries);
            await ctx.audit('ended', user.id, 'Teilnehmerstand eingefroren', row.id);
            break;
        case 'draw':
            if (row.status === 'drawn') break;
            if (row.status !== 'ended') throw ctx.httpError(409, 'Das Gewinnspiel muss zuerst beendet werden.');
            {
                const available = new Set(entries.map(entry => entry.id));
                const winners = choose(row.frozen.filter(id => available.has(id)), row.count, random);
                row = await ctx.data.update('giveaways', row.id, { status: 'drawn', drawnAt: now(), winners });
                await ctx.audit('drawn', user.id, 'Ziehung abgeschlossen, Zahl der Gewinne: ' + winners.length, row.id);
            }
            break;
        case 'publish':
            row = await publish(row, user);
            break;
        default:
            throw ctx.httpError(400, 'Unbekannte Aktion.');
        }
        return view(row, user, entries);
    }));
};
