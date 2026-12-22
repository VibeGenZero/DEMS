/** Channel allow-list and provider credentials stay in the host. A subscription belongs to one member. */
const messages = {
    unconfigured: 'Das Team hat noch keine Kanäle freigegeben.',
    credentials: 'Die Anbieteranmeldung fehlt oder ist abgelaufen. Bitte informiere das Team.',
    quota: 'Das Abruflimit ist erreicht. Wir warten auf die Freigabe des Anbieters.',
    error: 'Der Live-Status ist derzeit unbekannt. Wir versuchen es erneut.'
};
const stamp = value => new Date(value).toLocaleString('de-DE', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC';
const freshness = 120000;
const expiry = checkedAt => new Date(Date.parse(checkedAt) + freshness).toISOString();

exports.register = function register(ctx) {
    ctx.surfaces.navigation({ id: 'streams', access: 'member', title: 'Livestreams', icon: 'bi-broadcast' });
    let queue = Promise.resolve();
    function serial(work) {
        const result = queue.then(work);
        queue = result.catch(() => {});
        return result;
    }

    async function snapshot() {
        const result = await ctx.sources.streams();
        const expiresAt = expiry(result.checkedAt);
        const state = Date.parse(expiresAt) <= Date.now() && result.state === 'ok' ? 'error' : result.state;
        const live = state === 'ok' ? result.live : [];
        const text = messages[state] || (live.length ? 'Jetzt live auf Twitch' : 'Zurzeit ist kein freigegebener Kanal live.');
        return { channels: result.channels, text, live, expiresAt };
    }

    ctx.surfaces.dashboard({
        id: 'live', title: 'Livestreams', access: 'member', page: 'live',
        async provide() {
            let timer;
            try {
                const result = await Promise.race([snapshot(), new Promise(resolve => { timer = setTimeout(resolve, 600); })]);
                if (!result) return { text: 'Die Kanäle werden gerade geprüft.' };
                if (!result.live.length) return { text: result.text };
                return {
                    text: result.text, expiresAt: result.expiresAt,
                    links: result.live.slice(0, 6).map(row => ({
                        login: row.login, label: row.name + ' · ' + (row.title || 'Live') + ' · seit ' + stamp(row.startedAt)
                    }))
                };
            } finally { clearTimeout(timer); }
        }
    });
    ctx.routes.get('/status', { access: 'member' }, async ({ user, query }) => {
        if (Object.keys(query).length) throw ctx.httpError(400, 'Es können keine eigenen Kanäle abgefragt werden.');
        const result = await snapshot();
        const subscriptions = await ctx.data.where('alerts', 'userId', '==', user.id);
        const subscribed = result.channels.filter(row => subscriptions.some(s => s.channelId === row.id && s.enabled)).map(row => row.id);
        return { ...result, subscribed };
    });
    ctx.routes.put('/alerts', { access: 'member' }, async ({ user, body }) => {
        const { channelId, enabled } = body;
        if (typeof enabled !== 'boolean' || typeof channelId !== 'string' || Object.keys(body).some(key => !['channelId', 'enabled'].includes(key))) {
            throw ctx.httpError(400, 'Wähle einen freigegebenen Kanal und deine Benachrichtigung.');
        }
        const { channels } = await snapshot();
        if (!channels.some(row => row.id === channelId)) throw ctx.httpError(400, 'Dieser Kanal ist nicht freigegeben.');
        return serial(async () => {
            const key = user.id + ':' + channelId;
            const previous = await ctx.data.get('alerts', key);
            await ctx.data.set('alerts', key, { userId: user.id, channelId, enabled, last: previous?.last || '' });
            return { enabled };
        });
    });

    ctx.hooks.on('clock.tick', async () => {
        const { live, expiresAt } = await snapshot();
        if (!live.length) return;
        for (const candidate of await ctx.data.list('alerts')) {
            const row = live.find(stream => stream.id === candidate.channelId);
            if (!candidate.enabled || !row || row.session === candidate.last) continue;
            try {
                await serial(async () => {
                    const current = await ctx.data.get('alerts', candidate.id);
                    if (!current?.enabled || current.last === row.session || Date.parse(expiresAt) <= Date.now()) return;
                    await ctx.notifications.send({
                        userId: current.userId, sourceId: row.id, eventKey: 'live:' + row.session,
                        target: { type: 'plugin' }, message: row.name + ' ist jetzt live auf Twitch.', expiresAt
                    });
                    await ctx.data.update('alerts', current.id, { last: row.session });
                });
            } catch { ctx.log.warn('Ein Live-Hinweis konnte nicht zugestellt werden.'); }
        }
    });
};
