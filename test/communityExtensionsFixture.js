const { createTempDir } = require('./helpers');
const path = require('node:path');
const directory = createTempDir('extensions');
process.chdir(directory);
delete process.env.NODE_ENV;
process.env.SQLITE_PATH = path.join(directory, 'extensions.sqlite');

const { createDataApi } = require('../plugin-sdk/data');
const calendar = require('../plugin-sdk/calendar');

function fixture(plugin, id) {
    const data = createDataApi(id, { recordCollection() {} });
    const messages = [], events = [], registrations = [], audits = [];
    const admin = { id: 'manager', isAdmin: true, roles: [] };
    const member = { id: 'sam', roles: [] };
    const other = { id: 'ann', roles: [] };
    function start() {
        const handlers = {}, hooks = {};
        let dashboard;
        const ctx = {
            calendar: { zone: () => 'UTC', fromLocal: text => calendar.fromLocal(text, 'UTC') },
            data, events: { list: async () => events, get: async id => events.find(e => e.id === id) || null },
            registrations: { list: async (filter = {}) => registrations.filter(r =>
                Object.entries(filter).every(([key, value]) => r[key] === value)) },
            siteUrl: hash => 'https://example.test/#' + hash,
            audit(...args) { audits.push(args); },
            routes: Object.fromEntries(['get', 'post', 'put', 'delete'].map(method => [method,
                (route, options, handler) => { handlers[method + route] = handler; }])),
            surfaces: { dashboard(item) { dashboard = item.provide; }, navigation() {} },
            hooks: { on(name, fn) { hooks[name] = fn; } },
            settings: { get: async () => ({ successChannel: '12345' }) },
            forms: require('../plugin-sdk/forms'),
            discord: {
                async roleOptions() { return [{ id: 'moderators', name: 'Moderation' }]; },
                async sendChannelMessage(key, message) { messages.push(message); return true; }
            },
            notifications: { async send(message) { messages.push(message); return true; } },
            httpError: (status, message) => Object.assign(new Error(message), { status })
        };
        plugin.register(ctx);
        return {
            hooks, dashboard, ctx,
            call(method, route, user, body = {}, params = {}) {
                return handlers[method + route]({ user, body, params });
            }
        };
    }
    return { data, messages, events, registrations, audits, admin, member, other, start };
}

module.exports = { fixture };
