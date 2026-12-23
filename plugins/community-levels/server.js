const defaults = { thresholds: [100, 250, 500, 1000], attendancePoints: 90, checkinPoints: 10, ranking: false };
const positive = value => Number.isInteger(value) && value > 0 && value <= 1000000;

function progress(points, thresholds) {
    const level = thresholds.filter(value => value <= points).length;
    const next = thresholds[level] ?? null;
    const last = thresholds[level - 1] || 0;
    const percent = next === null ? 100 : Math.floor(100 * (points - last) / (next - last));
    return { points, level, next, percent };
}

function desiredCredits(event, registrations) {
    const result = new Map();
    if (!event || !['active', 'archived'].includes(event.status || 'active')) return result;
    for (const row of registrations) {
        if (row.status !== 'accepted' || !row.userId) continue;
        const add = kind => result.set(JSON.stringify([event.id, row.userId, kind]), { userId: row.userId, kind });
        if (row.checkedIn) add('checkin');
        if (event.status === 'archived' && (!event.checkinEnabled || row.checkedIn)) add('attendance');
    }
    return result;
}

exports.register = function register(ctx) {
    const member = { access: 'member' };
    let tail = Promise.resolve();
    function serial(fn) {
        const result = tail.then(fn);
        tail = result.catch(() => {});
        return result;
    }
    async function rules() {
        const row = await ctx.data.get('config', 'rules');
        if (!row) return defaults;
        const { thresholds, attendancePoints, checkinPoints, ranking } = row;
        return { thresholds, attendancePoints, checkinPoints, ranking };
    }

    /** Compare current attendance to credits with no reversal. Replays consume no new points. */
    async function reconcile(eventId, userId, removed = false) {
        const event = removed ? null : await ctx.events.get(eventId);
        const registrations = event ? await ctx.registrations.list({ eventId, userId }) : [];
        const wanted = desiredCredits(event, registrations);
        const entries = (await ctx.data.where('entries', 'eventId', '==', eventId)).filter(row => !userId || row.userId === userId);
        const reversed = new Set(entries.filter(row => row.reverses).map(row => row.reverses));
        const active = entries.filter(row => row.amount > 0 && !reversed.has(row.id));
        const at = new Date().toISOString();
        for (const row of active) {
            if (wanted.delete(row.sourceId)) continue;
            const { userId: owner, kind, sourceId, title } = row;
            await ctx.data.add('entries', {
                userId: owner, eventId, sourceId, kind, title, amount: -row.amount, reverses: row.id, at
            });
        }
        const settings = await rules();
        for (const [sourceId, { userId: owner, kind }] of wanted) {
            const amount = kind === 'attendance' ? settings.attendancePoints : settings.checkinPoints;
            await ctx.data.add('entries', {
                userId: owner, eventId, sourceId, kind, title: event.title || 'Event', amount, reverses: null, at
            });
        }
    }

    function changed({ registration, eventId }) {
        return serial(() => reconcile(eventId, registration.userId));
    }
    ctx.hooks.on('registration.checkedIn', changed);
    ctx.hooks.on('registration.corrected', changed);
    ctx.hooks.on('event.ended', ({ event }) => serial(() => reconcile(event.id)));
    ctx.hooks.on('event.cancelled', ({ event }) => serial(() => reconcile(event.id)));
    ctx.hooks.on('event.deleted', ({ eventId }) => serial(() => reconcile(eventId, undefined, true)));
    ctx.hooks.on('event.updated', ({ event, changed: fields }) => {
        if (fields.includes('status') || fields.includes('checkinEnabled')) return serial(() => reconcile(event.id));
    });

    ctx.routes.put('/settings', { access: 'admin' }, ({ user, body }) => serial(async () => {
        const { thresholds, attendancePoints, checkinPoints, ranking } = body;
        if (!Array.isArray(thresholds) || !thresholds.length || thresholds.length > 50 ||
            thresholds.some((value, i) => !positive(value) || (i > 0 && thresholds[i - 1] >= value))) {
            throw ctx.httpError(400, 'Gib 1 bis 50 streng aufsteigende, positive Schwellen bis 1.000.000 an.');
        }
        if (!positive(attendancePoints) || !positive(checkinPoints) || typeof ranking !== 'boolean') {
            throw ctx.httpError(400, 'Wähle positive, ganze Punktewerte bis 1.000.000 und die Ranglistenfreigabe.');
        }
        const values = { thresholds, attendancePoints, checkinPoints, ranking };
        await ctx.data.set('config', 'rules', values);
        await ctx.audit('rules', user.id, 'Levelschwellen, Punkte und Ranglistenfreigabe gespeichert');
        return values;
    }));

    ctx.routes.put('/visibility', member, ({ user, body }) => serial(async () => {
        if (typeof body.visible !== 'boolean') throw ctx.httpError(400, 'Wähle deine Sichtbarkeit aus.');
        if (body.visible) {
            if (!(await rules()).ranking) throw ctx.httpError(409, 'Die Rangliste ist deaktiviert.');
            await ctx.data.set('visible', user.id, { userId: user.id });
        } else await ctx.data.delete('visible', user.id);
        return { visible: body.visible };
    }));

    async function leaderboard(thresholds) {
        const balances = new Map((await ctx.data.list('visible')).map(({ userId }) => [userId, 0]));
        if (!balances.size) return [];
        for (const { userId, amount } of await ctx.data.list('entries')) {
            if (balances.has(userId)) balances.set(userId, balances.get(userId) + amount);
        }
        const ranking = [];
        for (const [id, points] of [...balances].sort((a, b) => b[1] - a[1])) {
            const person = await ctx.members.get(id);
            if (person?.name) ranking.push({ name: person.name, points, level: progress(points, thresholds).level });
            if (ranking.length === 25) break;
        }
        return ranking;
    }

    async function account(userId, thresholds, includeActivities = false) {
        const entries = await ctx.data.where('entries', 'userId', '==', userId);
        const points = entries.reduce((sum, row) => sum + row.amount, 0);
        const summary = progress(points, thresholds);
        if (!includeActivities || !entries.length) return { progress: summary, activities: [] };
        // Check current visibility even for historical credits. Keep the point ledger intact.
        const visible = new Set((await ctx.events.list()).filter(event => event.status !== 'draft'
            && !(event.private || event.isPrivate || event.hidden || event.visibility === 'private')).map(event => event.id));
        const activities = entries.map(({ eventId, kind, title, amount, at }) => ({
            kind, title: visible.has(eventId) ? title : 'Event', amount, at
        }))
            .sort((a, b) => b.at.localeCompare(a.at));
        return { progress: summary, activities };
    }

    ctx.routes.get('/', member, async ({ user }) => {
        const settings = await rules();
        const own = await account(user.id, settings.thresholds, true);
        const visible = Boolean(await ctx.data.get('visible', user.id));
        const ranking = settings.ranking ? await leaderboard(settings.thresholds) : [];
        return { ...own, settings, visible, ranking };
    });
    ctx.surfaces.profile({
        id: 'level', page: 'account', title: 'Community-Level', access: 'member',
        async provide({ userId }) {
            const own = await account(userId, (await rules()).thresholds);
            const { level, points, next } = own.progress;
            return { text: 'Level ' + level + ' · ' + points + ' Punkte' + (next ? ' · Noch ' + (next - points) + ' bis zum nächsten Level' : '') };
        }
    });
};
