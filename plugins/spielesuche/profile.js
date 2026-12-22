const { isDeepStrictEqual } = require('node:util');
const { clean, defaults } = require('./game');
const { roundInput } = require('./rounds');

const icons = new Set(require('./icons.json'));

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

    function selectionFields(options = []) {
        // The 1.5 client sends a single string for all fields.
        if (typeof options === 'string') {
            options = options.split(';').filter(clean).map(row => {
                const [name, values] = row.split(':');
                return { name, choices: values?.split(',') };
            });
        }
        check(Array.isArray(options) && options.length <= 3, 'Höchstens drei Auswahlfelder.');
        const names = new Set();
        return options.map(field => {
            const name = clean(field?.name);
            const choices = Array.isArray(field?.choices) ? field.choices.map(clean) : [];
            check(name && name.length <= 40 && !names.has(name.toLowerCase()),
                'Jedes Auswahlfeld braucht einen eigenen Namen mit bis zu 40 Zeichen.');
            names.add(name.toLowerCase());
            check(choices.length && choices.length <= 25 && new Set(choices).size === choices.length &&
                choices.every(v => v && v.length <= 50 && !v.includes(',')),
                'Pro Auswahlfeld sind 1 bis 25 unterschiedliche Werte mit je bis zu 50 Zeichen erlaubt.');
            return { name, choices };
        });
    }

    async function updateCatalog(input) {
        const { original, action, userId } = input;
        const items = [...await presets()];
        const removing = action === 'presetDelete';
        const label = clean(input.game);
        const match = items.findIndex(p => p.game.toLowerCase() === label.toLowerCase());
        // Compare only the edited entry so other admins can work on different games.
        let index = -1;
        if (original != null) {
            index = items.findIndex(p => isDeepStrictEqual(p, original));
            check(index >= 0, 'Diese Vorlage wurde inzwischen geändert oder gelöscht. Bitte öffne sie erneut.', 409);
        } else if (original === undefined && (removing || typeof input.options === 'string')) {
            index = match; // Legacy clients identify an existing preset by name.
        }
        if (removing) {
            check(index >= 0 && index === match, 'Vorlage nicht gefunden.', 404);
            items.splice(index, 1);
        } else {
            const game = await roundInput(ctx, input, check, items[index]);
            check(match < 0 || match === index, 'Für dieses Spiel gibt es bereits eine Vorlage.', 409);
            check(index >= 0 || items.length < 50, 'Der Katalog enthält bereits 50 Spielvorlagen.');
            // Keep appearance on updates from older clients. Empty strings restore the defaults.
            const { icon = items[index]?.icon ?? '', iconColor = items[index]?.iconColor ?? '' } = input;
            check(icon === '' || icons.has(icon), 'Wähle ein Symbol aus der Liste aus.');
            check(iconColor === '' || (typeof iconColor === 'string' && /^#[0-9a-f]{6}$/i.test(iconColor)),
                'Wähle eine gültige Farbe aus.');
            if (icon) game.icon = icon;
            if (iconColor) game.iconColor = iconColor.toUpperCase();
            items[index < 0 ? items.length : index] = { ...game, options: selectionFields(input.options) };
        }
        await db.set('catalog', 'games', { items });
        await ctx.audit('group.presets', userId, removing ? 'Spielvorlage gelöscht' : 'Spielvorlage gespeichert', label);
        return removing ? 'Spielvorlage gelöscht.' : 'Spielvorlage gespeichert.';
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
        if (action === 'presetSave' || action === 'presetDelete') {
            check(admin, 'Nur für Administratoren.', 403);
            return updateCatalog(input);
        }
        if (action === 'save' || action === 'forget') {
            const label = clean(title);
            check(label && label.length <= 32, 'Bitte einen gültigen Namen eingeben.');
            const items = (await templates(userId)).filter(t => t.title.toLowerCase() !== label.toLowerCase());
            if (action === 'save') {
                check(items.length < 3, 'Kein Platz für weitere Vorlagen.');
                items.push({ ...await roundInput(ctx, input, check), title: label });
            }
            await db.set('library', userId, { userId, items });
            return 'Vorlagen aktualisiert.';
        }
        return null;
    }
    return { personal, visible, templates, preferences, presets };
}
module.exports = { profiles };
