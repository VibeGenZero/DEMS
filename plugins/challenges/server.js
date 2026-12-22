/** Aggregate attendance only. No plugin copy of member identities or scores. */
function progress(goal, events, registrations, now) {
    const from = Date.parse(goal.start);
    const until = Date.parse(goal.end);
    const sources = new Set();
    for (const row of registrations) {
        if (row.status !== 'accepted' || !row.id || (goal.eventId && row.eventId !== goal.eventId)) continue;
        const event = events.get(row.eventId);
        if (!event) continue;
        const checkin = goal.type === 'checkins';
        if ((checkin || event.checkinEnabled) && !row.checkedIn) continue;
        if (!checkin && event.status !== 'archived') continue;
        const at = Date.parse(checkin ? row.checkedInAt : event.endDate || event.startDate);
        if (at >= from && at < until && at <= now) sources.add(row.id);
    }
    const phase = now < from ? 'upcoming' : now >= until ? 'ended' : 'active';
    return { count: sources.size, phase };
}

const eligible = event => !['cancelled', 'draft'].includes(event.status);
// SDK events retain the privacy flags of older imports. They override group visibility.
const hidden = event => event.private || event.isPrivate || event.hidden || event.visibility === 'private';
const stamp = () => new Date(Date.now()).toISOString();

async function parseGoal(ctx, body) {
    const { type, audience, active, target, notify, eventId } = body;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title || title.length > 80 || !['checkins', 'participations'].includes(type)
        || !['community', 'participants'].includes(audience) || typeof active !== 'boolean' || typeof notify !== 'boolean') {
        throw ctx.httpError(400, 'Bitte Titel, Zieltyp und Zielgruppe prüfen.');
    }
    if (!Number.isSafeInteger(target) || target < 1 || target > 1000000)
        throw ctx.httpError(400, 'Der Zielwert muss eine ganze Zahl zwischen 1 und 1.000.000 sein.');
    const start = ctx.calendar.fromLocal(body.start);
    const end = ctx.calendar.fromLocal(body.end);
    if (!start || !end || start >= end) throw ctx.httpError(400, 'Das Ende muss nach dem Start liegen.');
    if (audience === 'participants') {
        const event = await ctx.events.get(eventId);
        if (!event || !eligible(event)) throw ctx.httpError(400, 'Bitte einen gültigen Termin wählen.');
        if (notify) throw ctx.httpError(400, 'Discord-Meldungen sind nur für gemeinsame Community-Ziele verfügbar.');
    } else if (notify && !(await ctx.settings.get()).successChannel) {
        throw ctx.httpError(400, 'Bitte zuerst einen Discord-Kanal in den Plugin-Einstellungen festlegen.');
    }
    return { title, type, audience, active, target, start, end, eventId: audience === 'participants' ? eventId : null,
        notify, reachedAt: null, noticeClaimedAt: null, notifiedAt: null };
}

function register(ctx) {
    // All hook and route writes run in order in the single DEMS process.
    let pending = Promise.resolve();
    function serialize(work) {
        const result = pending.then(work);
        pending = result.catch(() => {});
        return result;
    }

    async function snapshot({ user, dashboard = false } = {}) {
        const goals = await ctx.data.list('goals');
        const admin = user?.isAdmin && !dashboard;
        if (!admin && !goals.some(goal => goal.active)) return { goals: [] };
        const [allEvents, registrations] = await Promise.all([ctx.events.list(), ctx.registrations.list()]);
        const dates = allEvents.filter(eligible);
        const events = new Map(dates.filter(event => !hidden(event)).map(event => [event.id, event]));
        const managed = admin ? new Map(dates.map(event => [event.id, event])) : events;
        const accepted = new Set(registrations.filter(r => r.userId === user?.id && r.status === 'accepted').map(r => r.eventId));
        const active = [];
        const now = Date.now();
        for (const goal of goals) {
            const { id, title, type, target, start, end, eventId, audience, reachedAt } = goal;
            if (!admin && (!goal.active || (eventId && (!events.has(eventId) || (user && !accepted.has(eventId)))))) continue;
            const { count, phase } = progress(goal, eventId ? managed : events, registrations, now);
            if (!user) {
                if (goal.active && !reachedAt && count >= target) await recordSuccess(goal);
                continue;
            }
            if (dashboard && phase !== 'active') continue;
            active.push({ id, title, type, target, start, end, audience, count, phase, reachedAt,
                ...(admin && { active: goal.active, notify: goal.notify, notifiedAt: goal.notifiedAt,
                    eventTitle: managed.get(eventId)?.name || managed.get(eventId)?.title || null }) });
        }
        active.sort((a, b) => Number(a.phase === 'ended') - Number(b.phase === 'ended') || a.end.localeCompare(b.end));
        const result = { goals: active, zone: ctx.calendar.zone() };
        if (admin) {
            result.events = dates.map(({ id, title, name, startDate }) => ({ id, title: title || name, startDate }));
            result.channel = !!(await ctx.settings.get()).successChannel;
        }
        return result;
    }

    async function recordSuccess(goal) {
        const reachedAt = stamp();
        await ctx.data.update('goals', goal.id, { reachedAt });
        if (!goal.notify || goal.eventId || goal.noticeClaimedAt) return;
        // Claim before delivery. A restart during an ambiguous Discord response must not duplicate it.
        await ctx.data.update('goals', goal.id, { noticeClaimedAt: stamp() });
        const sent = await ctx.discord.sendChannelMessage('successChannel', {
            text: `Gemeinsam geschafft! Unser Ziel „${goal.title}“ ist erreicht.`,
            link: { label: 'Gemeinsame Ziele', url: ctx.siteUrl('p/challenges') }
        });
        if (sent) await ctx.data.update('goals', goal.id, { notifiedAt: stamp() });
    }

    const refresh = () => serialize(() => snapshot());
    ctx.hooks.on('registration.checkedIn', refresh);
    ctx.hooks.on('registration.corrected', refresh);
    ctx.hooks.on('event.ended', refresh);
    ctx.hooks.on('event.cancelled', refresh);
    ctx.hooks.on('event.deleted', refresh);
    ctx.routes.get('/goals', { access: 'member' }, ({ user }) => snapshot({ user }));
    ctx.routes.post('/goals', { access: 'admin' }, ({ user, body }) => serialize(async () => {
        const goal = await ctx.data.add('goals', await parseGoal(ctx, body));
        await ctx.audit('goal.created', user.id, 'Gemeinsames Ziel angelegt', goal.id);
        await snapshot();
        return { id: goal.id };
    }));
    ctx.routes.put('/goals/:id', { access: 'admin' }, ({ user, params, body }) => serialize(async () => {
        const goal = await ctx.data.get('goals', params.id);
        if (!goal) throw ctx.httpError(404, 'Ziel nicht gefunden.');
        if (typeof body.active !== 'boolean') throw ctx.httpError(400, 'Ungültiger Zustand.');
        await ctx.data.update('goals', goal.id, { active: body.active });
        await ctx.audit('goal.changed', user.id, body.active ? 'Ziel aktiviert' : 'Ziel pausiert', goal.id);
        await snapshot();
        return { ok: true };
    }));
    ctx.surfaces.dashboard({
        id: 'goals', title: 'Gemeinsame Ziele', access: 'member', page: 'goals',
        async provide({ userId }) {
            const { goals } = await snapshot({ user: { id: userId }, dashboard: true });
            if (!goals.length) return null;
            const [first, ...others] = goals.slice(0, 7).map(goal => {
                const hours = Math.ceil((Date.parse(goal.end) - Date.now()) / 3600000);
                return `${goal.title} · ${goal.count} von ${goal.target} · noch ${hours > 24 ? Math.ceil(hours / 24) + ' Tage' : hours + ' Std.'}`;
            });
            return { text: first, items: others };
        }
    });
}

module.exports = { register };
