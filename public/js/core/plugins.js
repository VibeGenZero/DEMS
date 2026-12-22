/**
 * Plugin clients in the browser: loads the `client.js` of every enabled
 * plugin and hands it a `ui` object, the only door a plugin may use. Pages
 * live at `#p/<id>` in the shared `#plugin-section`; actions are named
 * `p:<id>:<name>`; requests go to `/api/plugins/<id>/…`.
 *
 * Everything a plugin gets is created here, so a later sandbox (an iframe
 * with a message bridge) can replace this file without touching plugins.
 */
import { fetchPluginList, importClient } from './plugin-loader.js';
import { registerActions } from './actions.js';
import { setSurfacesEnabled } from './plugin-surfaces.js';
import { avatar, emptyState } from './components.js';
import { navigateTo, onRouteLeave } from './router.js';
import { state } from './state.js';
import { placeNavMarker, syncNavbarHeight } from './tab-glider.js';
import { applyStyleData, escapeHtml, markdownPreview, renderMarkdownSafe, showConfirmDialog, showElement, showToast, toggleElement } from './ui.js';
import { showPasswordDialog } from './passwordDialog.js';
import { createThemeUi, hideThemePreview } from './pluginTheme.js';
import { openEventEditor } from '../admin/editor-page.js';
import { relativeDay } from '../events/cards.js';
import { watchLive } from './live-refresh.js';

const PLUGIN_ID = /^[a-z][a-z0-9-]{2,31}$/;
const ACTION_NAME = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
const TAB_ICON = /^bi-[a-z0-9-]+$/;
const TAB_LABEL_MAX = 30;
const REF_MAX = 100;
const ACCESS = ['member', 'admin'];
// Paths that could leave /api/plugins/<id>: dot segments (also percent-encoded), empty segments, backslashes
const UNSAFE_PATH = /\.\.|\/\/|\\|%2e/i;

const HELPERS = Object.freeze({
    escapeHtml, renderMarkdownSafe, markdownPreview, showToast, showConfirmDialog,
    avatar, emptyState, relativeDay, applyStyleData, showElement, toggleElement
});

/** @type {Map<string, { access: string, title: string, render: Function, leave: Function|null }>} */
const pages = new Map();
/** @type {Map<string, { label: string, icon: string, access: string, badge: number }>} */
const tabs = new Map();
const handlers = new Map();

function bindPluginActions(id, enabled) {
    for (const entry of handlers.get(id) || []) {
        if (enabled && !entry.dispose) entry.dispose = registerActions(entry.map);
        if (!enabled && entry.dispose) {
            entry.dispose();
            entry.dispose = null;
        }
    }
}
// A switch can be turned off in System while a client import is still pending.
const disabledPages = new Set();
let loading = null;
// Plugin whose page is shown; its leave() runs when another plugin page or route replaces it
let shownPluginId = null;

/**
 * Load every enabled plugin client once per page load (the logout reloads the
 * page). A list that could not be fetched (e.g. 403 of the privacy gate) is
 * asked for again by the next call.
 *
 * @param {Object} [options]
 * @param {Function} [options.importModule] -> `(url) => Promise<module>`; tests pass their own.
 * @returns {Promise<void>} -> Never rejects: a broken plugin is skipped and reported.
 */
export function loadPlugins({ importModule = (url) => import(url) } = {}) {
    if (!loading) loading = loadAll(importModule);
    return loading;
}

async function loadAll(importModule) {
    const entries = await fetchPluginList();
    if (!entries) {
        // Nothing was loaded: the next call may try again
        loading = null;
        return;
    }
    const valid = entries.filter(entry => entry && PLUGIN_ID.test(entry.id));
    await mountClients(valid, importModule);
}

async function mountClients(entries, importModule, attempt = 0) {
    // Settle all parallel imports before mounting in one turn. A late import
    // must not replace an already focused tab with a closed menu.
    const user = state.currentUser;
    const results = await Promise.allSettled(entries.map(entry => importClient(entry, importModule)));
    if (user !== state.currentUser) return;
    const interrupted = [];
    for (const [index, entry] of entries.entries()) {
        const { reason, status, value } = results[index];
        if (disabledPages.has(entry.id)) continue;
        if (status === 'rejected') {
            if (window.navigator?.onLine === false && reason?.name === 'TypeError') interrupted.push(entry.id);
            else reportFailure(entry, reason);
        } else if (value) mountPluginModule(entry, value);
    }
    if (interrupted.length) window.addEventListener('online', async () => {
        if (user !== state.currentUser) return;
        // Re-check the current server allow-list. A failed module URL can be
        // cached by the browser for the lifetime of the document.
        const allowed = await fetchPluginList();
        if (!allowed || user !== state.currentUser) return;
        const retry = allowed.filter(item => interrupted.includes(item?.id) && !disabledPages.has(item.id));
        await mountClients(retry, url => importModule(url + (url.includes('?') ? '&' : '?') + 'retry=' + (attempt + 1)), attempt + 1);
    }, { once: true });
}

function reportFailure(entry, err) {
    console.error(`Plugin "${entry.id}" could not be loaded:`, err);
    if (state.currentUser && state.currentUser.isAdmin) {
        showToast(`Plugin „${entry.name || entry.id}“ konnte nicht geladen werden.`, 'warning');
    }
}

/**
 * Call `module.register(ui)` of one client. A failure (also a rejected
 * promise) is reported and its page and tab are removed again.
 *
 * @param {Object} entry -> One item of GET /api/plugins.
 * @param {Object} module -> The imported client module.
 * @returns {void}
 */
export function mountPluginModule(entry, module) {
    const fail = (err) => {
        dropPlugin(entry.id);
        reportFailure(entry, err);
    };
    try {
        if (!module || typeof module.register !== 'function') throw new Error('client.js exports no register(ui)');
        const result = module.register(createPluginUi(entry));
        if (result && typeof result.then === 'function') result.catch(fail);
    } catch (err) {
        fail(err);
    }
}

function dropPlugin(pluginId) {
    bindPluginActions(pluginId, false);
    handlers.delete(pluginId);
    pages.delete(pluginId);
    if (removeTab(pluginId)) {
        placeNavMarker();
        syncNavbarHeight();
    }
}

/**
 * Build the `ui` object of one plugin (spec: "Frontend: client.js and ui").
 *
 * @param {Object} entry -> `{ id, name, version, official, permissions }` of GET /api/plugins.
 * @returns {Object} -> Frozen `ui`.
 */
export function createPluginUi(entry) {
    const id = entry.id;
    if (!PLUGIN_ID.test(id)) throw new Error(`Invalid plugin id "${id}"`);
    const permissions = Array.isArray(entry.permissions) ? [...entry.permissions] : [];
    const user = state.currentUser || {};
    const actionNames = new Set();
    const request = (method) => (path, body, options) => pluginRequest(id, method, path, body, options);
    function requireGallery() {
        if (!entry.official || id !== 'event-gallery' || !permissions.includes('media:upload')) {
            throw new Error('Diese Funktion ist der offiziellen Galerie vorbehalten.');
        }
    }
    const galleryApi = {
        upload(path, file, { alt, audience }) {
            requireGallery();
            return pluginRequest(id, 'POST', path, file, {}, { alt, audience });
        },
        imageUrl(path) {
            requireGallery();
            if (typeof path !== 'string' || !/^\/images\/[A-Za-z0-9_-]+(?:\/preview)?$/.test(path)) {
                throw new Error('Ungültiger Bildpfad.');
            }
            return '/api/plugins/' + id + path;
        }
    };

    return Object.freeze({
        plugin: Object.freeze({ id, name: String(entry.name || ''), version: String(entry.version || ''), official: entry.official === true }),
        user: Object.freeze({ id: user.id || '', name: user.displayName || user.username || '', avatar: user.avatar || '', isAdmin: user.isAdmin === true }),
        addPage(page) {
            const nav = permissions.includes('ui:extend') && entry.navigation;
            if (!nav) return addPage(id, page);
            if (nav.pluginId !== id || nav.access !== page.access || page.tab) throw new Error('Das Navigationsziel passt nicht zur Plugin-Seite.');
            return addPage(id, { ...page, tab: { label: nav.title, icon: nav.icon } });
        },
        setTabBadge: (count) => setTabBadge(id, count),
        actions: Object.freeze({
            register(map) {
                const prefixed = {};
                for (const [name, handler] of Object.entries(map || {})) {
                    if (!ACTION_NAME.test(name)) throw new Error(`Invalid action name "${name}"`);
                    if (typeof handler !== 'function') throw new Error(`Action "${name}" is no function`);
                    if (actionNames.has(name)) throw new Error(`Action "${name}" is registered twice`);
                    prefixed[`p:${id}:${name}`] = handler;
                }
                if (!handlers.has(id)) handlers.set(id, []);
                handlers.get(id).push({ map: prefixed, dispose: disabledPages.has(id) ? null : registerActions(prefixed) });
                Object.keys(map).forEach(name => actionNames.add(name));
            }
        }),
        api: Object.freeze({
            get: request('GET'), post: request('POST'), put: request('PUT'), delete: request('DELETE'), ...galleryApi,
            watch(path, { ready, revision, apply, status, denied }) {
                if (typeof path !== 'string' || !path.startsWith('/') || UNSAFE_PATH.test(path)) throw new Error('Ungültiger Plugin-Pfad.');
                if (shownPluginId !== id || !state.currentUser) throw new Error('Diese Seite ist nicht geöffnet.');
                return watchLive('/api/plugins/' + id + path, {
                    ready: () => shownPluginId === id && !disabledPages.has(id) && (!ready || ready()),
                    revision, apply, status, denied
                });
            }
        }),
        theme: createThemeUi(permissions),
        openEventEditor({ prefill = {}, ref } = {}) {
            if (!state.currentUser || !state.currentUser.isAdmin) throw new Error('openEventEditor is for admins only');
            if (!permissions.includes('events:draft')) throw new Error('openEventEditor needs the permission events:draft');
            const origin = { plugin: id, ref: String(ref ?? '') };
            if (!origin.ref || origin.ref.length > REF_MAX) throw new Error(`ref must have 1 to ${REF_MAX} characters`);
            // The origin comes from the core, never from the plugin; a poll decision is not the plugin's to make
            const { fromPoll, pluginOrigin, ...fields } = prefill && typeof prefill === 'object' ? prefill : {};
            return openEventEditor({ prefill: { ...fields, pluginOrigin: origin }, fresh: true });
        },
        navigate: (param) => navigateTo(`p/${id}${param ? `/${param}` : ''}`),
        helpers: HELPERS
    });
}

/**
 * fetch below /api/plugins/<id>; the path is checked before anything is sent.
 *
 * @returns {Promise<*>} -> Parsed JSON; rejects with the German `error` of a failed answer.
 */
function pluginRequest(id, method, path, body, reqOptions = {}, image = null) {
    if (typeof path !== 'string' || !path.startsWith('/') || UNSAFE_PATH.test(path)) throw new Error(`Invalid plugin path "${String(path)}"`);
    const needsPassword = Boolean(reqOptions && reqOptions.password === true);
    if (needsPassword && method === 'GET') throw new Error('password needs a mutating method');
    return (async () => {
        let payload = body;
        if (needsPassword) {
            const password = await showPasswordDialog('Gib das Admin-Reset-Passwort ein, um fortzufahren.');
            if (password === null) throw new Error('Abgebrochen.');
            const base = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
            payload = { ...base, password };
        }
        const headers = { 'X-CSRF-TOKEN': state.csrfToken };
        const options = { method, headers };
        if (image) {
            headers['Content-Type'] = payload.type;
            headers['X-Media-Alt'] = encodeURIComponent(image.alt);
            headers['X-Media-Audience'] = image.audience;
            options.body = payload;
        } else if (payload !== undefined && method !== 'GET') {
            headers['Content-Type'] = 'application/json';
            options.body = JSON.stringify(payload);
        }
        const res = await fetch(`/api/plugins/${id}${path}`, options);
        let json = null;
        try {
            json = await res.json();
        } catch { /* no JSON body */ }
        if (!res.ok) throw new Error((json && json.error) || 'Unbekannter Fehler.');
        return json;
    })();
}

function addPage(id, { access, title, render, leave, tab } = {}) {
    if (pages.has(id)) throw new Error('A plugin has one page');
    if (!ACCESS.includes(access)) throw new Error('access must be "member" or "admin"');
    if (typeof title !== 'string' || !title.trim()) throw new Error('title is required');
    if (typeof render !== 'function') throw new Error('render must be a function');
    if (leave !== undefined && typeof leave !== 'function') throw new Error('leave must be a function');
    if (tab !== undefined) {
        if (!tab || typeof tab.label !== 'string' || !tab.label.trim() || tab.label.length > TAB_LABEL_MAX) throw new Error(`tab.label needs 1 to ${TAB_LABEL_MAX} characters`);
        if (!TAB_ICON.test(tab.icon)) throw new Error('tab.icon must be a Bootstrap icon (bi-*)');
    }
    pages.set(id, { access, title: title.trim(), render, leave: leave || null, tab });
    const isAdmin = !!(state.currentUser && state.currentUser.isAdmin);
    if (tab && state.currentUser && !disabledPages.has(id) && (access === 'member' || isAdmin)) addTab(id, tab, access);
}

export function pluginTabVisible(id) {
    const page = pages.get(id);
    return Boolean(state.currentUser && page?.tab && tabs.has(id) && !disabledPages.has(id)
        && (page.access === 'member' || state.currentUser.isAdmin));
}

async function loadNewNavigation(id) {
    const user = state.currentUser;
    if (!user || user.privacyRequired) return;
    if (loading) await loading;
    if (pages.has(id) || disabledPages.has(id)) return;
    const entry = (await fetchPluginList())?.find(client => client.id === id && client.navigation);
    if (!entry || state.currentUser !== user || disabledPages.has(id)) return;
    try {
        const module = await importClient(entry, url => import(url));
        if (module && state.currentUser === user && !pages.has(id)) mountPluginModule(entry, module);
    } catch (error) { reportFailure(entry, error); }
}

/** Reflect successful admin changes without registering a client twice. */
export function setPluginPageEnabled(id, enabled, surfaces = []) {
    setSurfacesEnabled(id, enabled);
    bindPluginActions(id, enabled);
    if (!enabled) {
        disabledPages.add(id);
        if (shownPluginId === id) {
            leaveShownPage();
            navigateTo('events');
        }
        if (removeTab(id)) {
            placeNavMarker();
            syncNavbarHeight();
        }
        return;
    }
    disabledPages.delete(id);
    const page = pages.get(id);
    if (!page && surfaces.some(row => row.kind === 'navigation')) void loadNewNavigation(id);
    if (page?.tab && !tabs.has(id) && state.currentUser && (page.access === 'member' || state.currentUser.isAdmin)) {
        addTab(id, page.tab, page.access);
    }
}

// Plugin destinations join the shared navigation and command palette.
function addTab(id, { label, icon }, access) {
    tabs.set(id, { label: label.trim(), icon, access, badge: 0 });
    renderPluginTabs();
    placeNavMarker();
    syncNavbarHeight();
}

function clearTabElements(ids) {
    for (const id of ids) {
        document.getElementById(`nav-p-${id}-badge`)?.remove();
        document.getElementById(`nav-p-${id}-link`)?.remove();
        document.getElementById(`nav-p-${id}`)?.remove();
    }
    document.getElementById('nav-plugins-menu')?.remove();
    document.getElementById('nav-plugins-group')?.remove();
    applyBadgeValue(document.getElementById('nav-plugins-badge'), 0);
}

// A flat group works in the desktop dropdown, the sidebar and the folded
// phone header. Only the outer dropdown handles keyboard movement and Escape.
function renderTabGroup() {
    const destinations = document.getElementById('nav-destinations');
    if (!destinations) return;
    const items = [...tabs.entries()].map(([id, { label, icon }]) => {
        const safeId = escapeHtml(id);
        const linkHtml = `<a class="nav-link dropdown-item" id="nav-p-${safeId}-link" href="#p/${safeId}" data-section="p-${safeId}-section">`
            + `<i class="bi ${escapeHtml(icon)}" aria-hidden="true"></i>${escapeHtml(label)}`
            + `<span class="badge rounded-pill text-bg-danger is-hidden" id="nav-p-${safeId}-badge"></span></a>`;
        return { id, linkHtml, liHtml: `<li id="nav-p-${safeId}">${linkHtml}</li>` };
    });
    const group = document.createElement('li');
    group.id = 'nav-plugins-group';
    group.innerHTML = `<span class="nav-group-title">Erweiterungen</span>`
        + `<ul class="list-unstyled mb-0" id="nav-plugins-menu">${items.map(entry => entry.liHtml).join('')}</ul>`;
    destinations.insertAdjacentElement('afterend', group);
    for (const { id, linkHtml } of items) {
        const li = document.getElementById(`nav-p-${id}`);
        if (li && !li.innerHTML) li.innerHTML = linkHtml;
    }
}

function applyBadgeValue(badge, count) {
    if (!badge) return;
    const value = Math.max(0, Math.floor(Number(count) || 0));
    badge.textContent = value > 99 ? '99+' : String(value);
    toggleElement(badge, value > 0);
}

function syncTabBadges() {
    let total = 0;
    for (const [id, tab] of tabs.entries()) {
        total += tab.badge;
        applyBadgeValue(document.getElementById(`nav-p-${id}-badge`), tab.badge);
    }
    applyBadgeValue(document.getElementById('nav-plugins-badge'), total);
}

function syncActivePluginTab() {
    for (const [id, tab] of tabs) {
        const link = document.getElementById(`nav-p-${id}-link`);
        if (!link) continue;
        link.title = tab.label;
        link.querySelector('.bi')?.setAttribute('aria-hidden', 'true');
        link.classList.toggle('active', id === shownPluginId);
        if (id === shownPluginId) link.setAttribute('aria-current', 'page');
        else link.removeAttribute?.('aria-current');
    }
}

function renderPluginTabs() {
    const focused = document.activeElement?.closest?.('#nav-plugins-menu a')?.id;
    clearTabElements([...tabs.keys()]);
    if (tabs.size) renderTabGroup();
    if (focused) (document.getElementById(focused) || document.getElementById('nav-more-toggle'))?.focus();
    syncTabBadges();
    syncActivePluginTab();
}

// Callers move the navbar marker and height afterwards; true when a tab was removed
function removeTab(id) {
    if (!tabs.has(id)) return false;
    clearTabElements([id]);
    tabs.delete(id);
    renderPluginTabs();
    return true;
}

function setTabBadge(id, count) {
    const tab = tabs.get(id);
    if (!tab) return;
    const next = Math.max(0, Math.floor(Number(count) || 0));
    if (tab.badge === next) return;
    tab.badge = next;
    syncTabBadges();
    placeNavMarker(false);
}

/**
 * Remove every plugin tab from the navbar (logout).
 *
 * @returns {void}
 */
export function unloadPluginTabs() {
    if (shownPluginId) leaveShownPage();
    for (const id of handlers.keys()) bindPluginActions(id, false);
    handlers.clear();
    for (const item of document.querySelectorAll('[data-plugin-surface]')) item.remove();
    const ids = [...tabs.keys()];
    tabs.clear();
    clearTabElements(ids);
    hideThemePreview();
    placeNavMarker();
    syncNavbarHeight();
}

// leave() of the shown plugin page; a broken one must not stop the next page
function leaveShownPage() {
    const prevId = shownPluginId;
    const page = pages.get(prevId);
    shownPluginId = null;
    if (prevId) document.getElementById(`nav-p-${prevId}-link`)?.classList.remove('active');
    if (!page || !page.leave) return;
    try {
        page.leave();
    } catch (err) {
        console.error('Plugin page leave failed:', err);
    }
}

// The address still shows this plugin's page (it may have changed while the plugins loaded)
const stillWanted = (pluginId) => window.location.hash.replace('#', '').split('/').slice(0, 2).join('/') === `p/${pluginId}`;

/**
 * Show the page of a plugin (router, `#p/<id>/<param>`).
 *
 * @param {string} pluginId -> Plugin id from the address.
 * @param {string} [param] -> Rest of the address after the id ('' without).
 * @returns {Promise<void>} -> Resolves when the page is rendered.
 */
export async function showPluginPage(pluginId, param = '') {
    if (!pages.has(pluginId) && loading) {
        // A deep link can arrive before the plugins are loaded
        await loading;
        if (!stillWanted(pluginId)) return;
    }
    const page = pages.get(pluginId);
    if (!page || disabledPages.has(pluginId) || (page.access === 'admin' && !(state.currentUser && state.currentUser.isAdmin))) {
        navigateTo('events');
        return;
    }
    if (shownPluginId && shownPluginId !== pluginId) leaveShownPage();
    shownPluginId = pluginId;
    onRouteLeave(leaveShownPage);

    document.getElementById('plugin-section').style.display = 'block';
    document.getElementById('plugin-title').textContent = page.title;
    syncActivePluginTab();
    placeNavMarker();
    const root = document.getElementById('plugin-root');
    root.innerHTML = '';
    const container = document.createElement('div');
    root.appendChild(container);
    try {
        await page.render(container, param);
    } catch (err) {
        console.error(`Plugin page "${pluginId}" failed:`, err);
        container.innerHTML = emptyState({ icon: 'exclamation-triangle', title: 'Plugin-Seite konnte nicht geladen werden', text: '' });
    }
}
