const pad = value => String(value).padStart(2, '0');
const dayMs = 86400000;

function localDate(instant, zone) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: zone, day: 'numeric', month: 'numeric', year: 'numeric'
    }).formatToParts(instant);
    const value = type => Number(parts.find(part => part.type === type).value);
    const year = value('year'), month = value('month'), day = value('day');
    return { year, month, day, key: year + '-' + pad(month) + '-' + pad(day) };
}

function valid(year, month, day) {
    return Number.isInteger(month) && month >= 1 && month <= 12 && Number.isInteger(day)
        && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

exports.register = function register(ctx, now = () => new Date()) {
    ctx.surfaces.navigation({ id: 'birthdays', access: 'member', title: 'Geburtstage', icon: 'bi-cake2' });
    const member = { access: 'member' };
    const today = () => localDate(now(), ctx.calendar.zone());
    let tail = Promise.resolve();
    function serial(fn) {
        const result = tail.then(fn);
        tail = result.catch(() => {});
        return result;
    }

    async function own(userId) {
        const row = await ctx.data.get('birthdays', userId);
        if (!row) return null;
        const { day, month, visible } = row;
        const greet = visible && Boolean((await ctx.data.get('greetings', userId))?.enabled);
        return { day, month, visible, greet };
    }

    async function save(userId, { day, month, visible, greet }) {
        const previous = await ctx.data.get('greetings', userId);
        await ctx.data.set('birthdays', userId, { userId, day, month, visible });
        // Keep the receipt on a change, so toggling consent cannot duplicate the daily message.
        await ctx.data.set('greetings', userId, { userId, enabled: greet, last: previous?.last || '' });
        return { day, month, visible, greet };
    }

    ctx.routes.put('/', member, ({ user, body }) => serial(async () => {
        if (Object.keys(body).some(key => !['day', 'month', 'visible', 'greet'].includes(key))) {
            throw ctx.httpError(400, 'Speichere nur Tag, Monat und deine Freigaben.');
        }
        if (!valid(2000, body.month, body.day)) throw ctx.httpError(400, 'Diesen Tag gibt es im gewählten Monat nicht.');
        if (typeof body.visible !== 'boolean' || typeof body.greet !== 'boolean' || (body.greet && !body.visible)) {
            throw ctx.httpError(400, 'Eine Gratulation braucht deine Freigabe für den Kalender.');
        }
        return save(user.id, body);
    }));
    ctx.routes.post('/revoke', member, ({ user }) => serial(async () => {
        const row = await own(user.id);
        return row ? save(user.id, { ...row, visible: false, greet: false }) : null;
    }));
    ctx.routes.delete('/', member, ({ user }) => serial(async () => {
        await ctx.data.delete('birthdays', user.id);
        await ctx.data.delete('greetings', user.id);
        return { deleted: true };
    }));

    async function dates(year, month) {
        const rows = await ctx.data.where('birthdays', 'month', '==', month);
        return rows.filter(row => row.visible && valid(year, month, row.day)).sort((a, b) => a.day - b.day);
    }
    const nameOf = async row => (await ctx.members.get(row.userId))?.name || '';

    ctx.routes.get('/', member, async ({ user, query }) => {
        const date = today();
        const year = Number(query.year ?? date.year), month = Number(query.month ?? date.month);
        if (!Number.isInteger(year) || year < 1900 || year > 9999 || !valid(year, month, 1)) {
            throw ctx.httpError(400, 'Wähle einen gültigen Kalendermonat.');
        }
        const days = [];
        for (const row of await dates(year, month)) {
            const name = await nameOf(row);
            if (name) days.push({ day: row.day, name });
        }
        return { own: await own(user.id), year, month, days, zone: ctx.calendar.zone() };
    });

    ctx.surfaces.profile({
        id: 'preferences', access: 'member', title: 'Geburtstag', page: 'profile',
        async provide({ userId }) {
            const row = await own(userId);
            if (!row) return { text: 'Tag und Monat freiwillig angeben und die Sichtbarkeit selbst festlegen.' };
            return { text: pad(row.day) + '.' + pad(row.month) + '. · ' + (row.visible ? 'Für Mitglieder sichtbar' : 'Nur für dich sichtbar') };
        }
    });
    ctx.surfaces.dashboard({
        id: 'upcoming', access: 'member', title: 'Geburtstage', page: 'calendar',
        async provide({ userId }) {
            if (!userId) return null;
            const { year, month, day } = today();
            const start = Date.UTC(year, month - 1, day);
            const items = [];
            for (const offset of [0, 1]) {
                const date = new Date(Date.UTC(year, month - 1 + offset, 1));
                const y = date.getUTCFullYear(), m = date.getUTCMonth() + 1;
                for (const row of await dates(y, m)) {
                    const delta = Date.UTC(y, m - 1, row.day) - start;
                    if (delta < 0 || delta >= 14 * dayMs) continue;
                    const name = await nameOf(row);
                    if (name) items.push((delta ? pad(row.day) + '.' + pad(m) + '.' : 'Heute') + ' · ' + name.slice(0, 120));
                    if (items.length === 6) break;
                }
                if (items.length === 6) break;
            }
            return items.length ? { text: 'In den nächsten 14 Tagen', items } : null;
        }
    });

    ctx.hooks.on('clock.tick', async () => {
        const date = today();
        for (const candidate of await dates(date.year, date.month)) {
            if (candidate.day !== date.day) continue;
            try {
                await serial(async () => {
                    // Re-read consent and the local date immediately before sending.
                    const { userId } = candidate;
                    const row = await ctx.data.get('birthdays', userId);
                    const preference = await ctx.data.get('greetings', userId);
                    const { key, day, month } = today();
                    if (!row?.visible || !preference?.enabled || preference.last === key || day !== row.day || month !== row.month) return;
                    await ctx.notifications.send({
                        userId, sourceId: 'birthday', eventKey: key, target: { type: 'plugin' },
                        message: 'Herzlichen Glückwunsch zum Geburtstag! Wir wünschen dir einen schönen Tag.'
                    });
                    await ctx.data.update('greetings', userId, { last: key });
                });
            } catch {
                ctx.log.warn('A birthday greeting could not be queued.');
            }
        }
    });
};
