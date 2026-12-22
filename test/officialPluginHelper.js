/** Model the SDK boundary, with persistent in-memory data across register() calls. */
function officialPlugin(register, overrides = {}) {
    const collections = new Map();
    const records = name => {
        if (!collections.has(name)) collections.set(name, new Map());
        return collections.get(name);
    };
    const data = {
        async get(name, id) { return structuredClone(records(name).get(id) || null); },
        async list(name) { return structuredClone([...records(name).values()]); },
        async where(name, field, op, value) {
            if (op !== '==') throw new Error('Unsupported test query');
            return (await data.list(name)).filter(row => row[field] === value);
        },
        async set(name, id, fields) {
            records(name).set(id, structuredClone({ ...fields, id }));
            return data.get(name, id);
        },
        async add(name, fields) { return data.set(name, String(records(name).size + 1), fields); },
        async update(name, id, fields) {
            const before = await data.get(name, id);
            if (!before) throw new Error('Document missing');
            return data.set(name, id, { ...before, ...fields });
        },
        async delete(name, id) { records(name).delete(id); }
    };
    const audit = [], notices = [], messages = [];
    let routes, hooks, cards, groups;
    function start() {
        routes = new Map();
        hooks = new Map();
        cards = new Map();
        const ctx = {
            data,
            httpError: (status, msg) => Object.assign(new Error(msg), { status }),
            settings: { get: async () => ({}) },
            members: { get: async id => ({ id, name: 'Spieler ' + id }), contacts: async () => [] },
            media: { list: async () => [] },
            audit: async (...args) => audit.push(args),
            log: { info() {}, warn() {}, error() {} },
            hooks: { on(name, callback) { hooks.set(name, callback); } },
            surfaces: Object.fromEntries(['navigation', 'dashboard', 'profile'].map(kind =>
                [kind, row => cards.set(kind + ':' + row.id, row)])),
            routes: Object.fromEntries(['get', 'post', 'put', 'delete'].map(method =>
                [method, (url, options, handler) => routes.set(method + ' ' + url, { ...options, handler })])),
            notifications: { send: async notice => { notices.push(notice); return { immediate: false }; } },
            discord: { groups: fn => { groups = fn; }, sendDM: async (...args) => messages.push(args) },
            ...overrides
        };
        register(ctx);
    }
    start();
    async function request(method, path, user, body = {}, params = {}, query = {}) {
        const route = routes.get(method + ' ' + path);
        if (!route) throw new Error('Route missing: ' + method + ' ' + path);
        if (route.access === 'admin' && !user.isAdmin) throw new Error('Nur für Administratoren');
        const result = await route.handler({ user: { name: user.id, ...user }, body, params, query });
        return structuredClone(result);
    }
    return {
        data, audit, messages, notices, restart: start, request,
        emit: (name, value) => hooks.get(name)(value),
        groups: () => groups(),
        card: (key, userId) => cards.get(key).provide({ userId })
    };
}
module.exports = { officialPlugin };
