/** Display data only. No plugin code is called for a public request. */
const { isPlainObject } = require('./manifest');
const SURFACE_ID = /^[a-z][a-z0-9-]{0,31}$/;
const kinds = ['dashboard', 'profile', 'navigation', 'site'];

function text(value, max) {
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Ungültiger Bausteintext.');
    return value.trim();
}

function content(value) {
    if (!isPlainObject(value) || Object.keys(value).some(key => !['text', 'items'].includes(key))) {
        throw new Error('Nur Text und Listeneinträge sind erlaubt.');
    }
    const result = { text: text(value.text, 500) };
    if (value.items !== undefined) {
        if (!Array.isArray(value.items) || value.items.length > 6) throw new Error('Höchstens sechs Listeneinträge erlaubt.');
        result.items = value.items.map(item => text(item, 160));
    }
    return result;
}

// Only the official streaming widget can carry a Twitch login. No arbitrary URL or embed.
function display(row, value) {
    if (row.pluginId !== 'streaming' || row.kind !== 'dashboard' || !value.links) return content(value);
    const { links, expiresAt, ...plain } = value;
    if (!Array.isArray(links) || links.length > 6 || !Number.isFinite(Date.parse(expiresAt)) ||
        Date.parse(expiresAt) > Date.now() + 120000) throw new Error('Ungültige Live-Anzeige.');
    if (Date.parse(expiresAt) <= Date.now()) return { text: 'Der Live-Status ist abgelaufen.' };
    return { ...content(plain), expiresAt, links: links.map(({ login, label }) => {
        if (typeof login !== 'string' || !/^[a-z0-9_]{1,25}$/.test(login)) throw new Error('Ungültiger Kanalname.');
        return { login, label: text(label, 240) };
    }) };
}

function createSurfaceApi({ id: pluginId, manifest, requireOpen, requirePermission, register }) {
    const ids = new Set();
    let navigation = false;
    function add(kind, definition) {
        requireOpen();
        requirePermission(kind === 'site' ? 'site:publish' : 'ui:extend');
        const { id, title, access, icon, provide } = definition || {};
        if (typeof id !== 'string' || !SURFACE_ID.test(id) || ids.has(id) || ids.size >= 24) {
            throw new Error('Ungültige oder bereits verwendete Baustein-ID.');
        }
        const item = { kind, id, pluginId, key: 'plugin:' + pluginId + ':' + id, title: text(title, kind === 'navigation' ? 30 : 80), access };
        if (kind === 'site') {
            if (access !== 'public') throw new Error('Die Freigabe für die öffentliche MiniPage fehlt.');
            item.content = content(definition.content);
        } else {
            if (!['member', 'admin'].includes(access)) throw new Error('Die Zugriffsregel fehlt.');
            if (kind === 'navigation') {
                if (!manifest.client || navigation || typeof icon !== 'string' || !/^bi-[a-z0-9-]{1,48}$/.test(icon)) {
                    throw new Error('Erwartet wird ein einzelnes Navigationsziel mit Client und Symbol.');
                }
                item.icon = icon;
                navigation = true;
            } else {
                if (typeof provide !== 'function') throw new Error('Der Baustein benötigt eine Datenquelle.');
                if (definition.page !== undefined) {
                    if (!manifest.client || typeof definition.page !== 'string' || !SURFACE_ID.test(definition.page))
                        throw new Error('Unbekannte Plugin-Unterseite.');
                    item.page = definition.page;
                }
                item.provide = provide;
            }
        }
        register(item);
        ids.add(id);
    }
    return Object.freeze(Object.fromEntries(kinds.map(kind => [kind, definition => add(kind, definition)])));
}

function createSurfaceRegistry(records, isEnabled) {
    function active(kind, user) {
        return [...records.values()].filter(record => isEnabled(record.id)).flatMap(record => record.surfaces)
            .filter(row => row.kind === kind && (row.access === 'public' || (user?.id && (row.access === 'member' || user.isAdmin))));
    }
    const metadata = ({ provide, content: data, ...row }) => structuredClone(row);
    const surfaces = (kind, user) => active(kind, user).map(metadata);
    const publicBlocks = () => active('site').map(row => ({
        pluginId: row.pluginId, blockId: row.id, title: row.title,
        ...(row.validUntil && row.validUntil < Date.now()
            ? { text: 'Der Spielserver-Status ist derzeit unbekannt.' } : structuredClone(row.content))
    }));

    async function renderSurfaces(kind, user, hidden = []) {
        if (!user?.id || !['dashboard', 'profile'].includes(kind)) return [];
        const rows = active(kind, user).filter(row => !hidden.includes(row.key));
        const values = await Promise.all(rows.map(async row => {
            let timer;
            try {
                const timeout = new Promise((_, reject) => {
                    timer = setTimeout(() => reject(new Error('Zeitüberschreitung')), 750);
                });
                const value = await Promise.race([row.provide({ userId: user.id }), timeout]);
                if (!value || !isEnabled(row.pluginId)) return null;
                return { ...metadata(row), ...display(row, value) };
            } catch (error) {
                console.warn('[plugin:' + row.pluginId + '] Surface unavailable:', row.id, error?.name);
                return null;
            } finally {
                clearTimeout(timer);
            }
        }));
        return values.filter(Boolean);
    }

    return { surfaces, renderSurfaces, publicBlocks };
}

module.exports = { SURFACE_ID, createSurfaceApi, createSurfaceRegistry };
