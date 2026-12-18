const { clean, validate, defaults } = require('./game');

function profiles(ctx, check) {
    const db = ctx.data;
    const preferences = async (id) => (await db.get('profiles', id)) || {};
    const templates = async (id) => (await db.get('library', id))?.items || [];
    const presets = async () => (await db.get('catalog', 'games'))?.items || defaults;

    async function visible(userId, own = false) {
        const p = await preferences(userId);
        const stats = await db.get('stats', userId);
        const score = (await db.list('votes')).reduce((n, v) => n + (v.target === userId ? v.score : 0), 0);
        return {
            color: p.color,
            tags: own || p.showTags ? p.tags : undefined,
            score,
            stats:
                (own || p.showStats !== false) && stats
                    ? {
                          hosted: stats.hosted,
                          joined: stats.joined,
                          last: stats.last,
                          favorites: stats.favorites?.slice(0, 3)
                      }
                    : null
        };
    }

    async function personal(input, admin) {
        const { action, userId, title, showStats, showTags } = input;
        if (action === 'color' || action === 'profile') {
            const profile = await preferences(userId);
            if (action === 'color') {
                const color = clean(input.color).replace(/^#/, '');
                check(/^[0-9a-f]{6}$/i.test(color), 'Bitte eine Farbe als Hex-Code angeben.');
                profile.color = '#' + color.toUpperCase();
            } else {
                if (typeof showStats === 'boolean') profile.showStats = showStats;
                if (typeof showTags === 'boolean') profile.showTags = showTags;
                if (typeof input.tags === 'string') profile.tags = clean(input.tags).slice(0, 220);
            }
            await db.set('profiles', userId, { ...profile, userId });
            return 'Profil gespeichert.';
        }
        if (['save', 'forget', 'presetSave', 'presetDelete'].includes(action)) {
            const shared = action.startsWith('preset');
            check(!shared || admin, 'Nur für Administratoren.', 403);
            const label = clean(shared ? input.game : title);
            check(label && label.length <= (shared ? 60 : 32), 'Bitte einen gültigen Namen eingeben.');
            const all = shared ? await presets() : await templates(userId);
            const items = all.filter((t) => (shared ? t.game : t.title).toLowerCase() !== label.toLowerCase());
            if (action === 'save' || action === 'presetSave') {
                check(items.length < (shared ? 50 : 3), 'Kein Platz für weitere Vorlagen.');
                const game = validate(input, check);
                if (shared) {
                    const options = clean(input.options)
                        .split(';')
                        .filter(Boolean)
                        .map((row) => {
                            const [name, values] = row.split(':');
                            const choices = values?.split(',').map(clean).filter(Boolean);
                            check(
                                clean(name) &&
                                    name.length <= 40 &&
                                    choices?.length &&
                                    choices.length <= 25 &&
                                    choices.every((v) => v.length <= 50),
                                'Optionen bitte als Modus: A, B; Karte: C, D angeben.'
                            );
                            return { name: clean(name), choices };
                        });
                    check(options.length <= 3, 'Höchstens drei Auswahlfelder.');
                    items.push({ ...game, options });
                } else items.push({ ...game, title: label });
            }
            if (shared) {
                await db.set('catalog', 'games', { items });
                await ctx.audit('group.presets', userId, 'Spielekatalog geändert', label);
            } else await db.set('library', userId, { userId, items });
            return 'Vorlagen aktualisiert.';
        }
        return null;
    }
    return { personal, visible, templates, preferences, presets };
}
module.exports = { profiles };
