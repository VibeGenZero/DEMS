/** Read known widgets only. A new widget gets one place after the saved order. */
const CORE_WIDGETS = ['next', 'tasks', 'week', 'badges', 'community', 'discovery'];
const KEYS = ['startPage', 'widgetOrder', 'hiddenWidgets'];

function dashboardSettings(profile = {}, ids = CORE_WIDGETS) {
    const known = values => (Array.isArray(values) ? values.filter(id => ids.includes(id)) : []);
    return {
        startPage: profile.startPage === 'home' ? 'home' : 'events',
        widgetOrder: [...new Set([...known(profile.widgetOrder), ...ids])],
        hiddenWidgets: [...new Set(known(profile.hiddenWidgets))]
    };
}

function dashboardPatch(body, ids = CORE_WIDGETS) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const keys = Object.keys(body);
    if (keys.length === 1 && body.reset === true) return dashboardSettings({}, ids);
    if (!keys.length || keys.some(key => !KEYS.includes(key))) return null;
    if ('startPage' in body && !['events', 'home'].includes(body.startPage)) return null;
    for (const key of ['widgetOrder', 'hiddenWidgets']) {
        if (!(key in body)) continue;
        if (!Array.isArray(body[key]) || body[key].some(id => !ids.includes(id))) return null;
    }
    const normalized = dashboardSettings(body, ids);
    return Object.fromEntries(keys.map(key => [key, normalized[key]]));
}

function preserveDormantWidgets(profile, patch, ids) {
    const stored = { ...patch };
    for (const key of ['widgetOrder', 'hiddenWidgets']) {
        if (!Array.isArray(profile[key]) || !patch[key]) continue;
        stored[key] = [...patch[key]];
        profile[key].forEach((value, index) => {
            if (typeof value === 'string' && /^plugin:[a-z0-9-]{3,32}:[a-z0-9-]{1,32}$/.test(value) &&
                !ids.includes(value) && !stored[key].includes(value)) stored[key].splice(index, 0, value);
        });
    }
    return stored;
}

function dashboardRegistry(user) {
    let widgets = [];
    try { widgets = require('../plugin-sdk').pluginHost().surfaces('dashboard', user); }
    catch { /* The core also runs before the plugin host has started. */ }
    return { widgets, ids: [...CORE_WIDGETS, ...widgets.map(item => item.key)] };
}

async function loadDashboardSettings(userId, registry = dashboardRegistry({ id: userId })) {
    const { db, doc, getDoc } = require('../firebaseAdmin');
    const snap = await getDoc(doc(db, 'users', userId));
    return dashboardSettings(snap.exists() ? snap.data() : {}, registry.ids);
}

/** Keep old response shapes when the installation has no active plugin areas. */
async function memberSurfaces(kind, user) {
    try {
        const host = require('../plugin-sdk').pluginHost();
        const registry = dashboardRegistry(user);
        if (!registry.widgets.length && !host.surfaces(kind, user).length) return {};
        const settings = await loadDashboardSettings(user.id, registry);
        const items = await host.renderSurfaces(kind, user, settings.hiddenWidgets);
        return { extensions: { widgets: registry.widgets, items, ...settings } };
    } catch (error) {
        console.warn('Plugin surfaces unavailable:', error.message);
        return {};
    }
}

module.exports = { dashboardSettings, dashboardPatch, loadDashboardSettings, dashboardRegistry, preserveDormantWidgets, memberSurfaces };
