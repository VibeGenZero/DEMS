/**
 * Shared helpers for the node:test suites.
 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.join(__dirname, '..');

// Variables that would leak the developer's own setup into a test process
const LEAKING_PREFIXES = ['TWITCH_', 'GAME_STATUS_', 'DISCORD_', 'DEV_', 'PG', 'PLUGINS_', 'WEB_PUSH_'];
const LEAKING_KEYS = ['NODE_ENV', 'DATABASE_URL', 'SQLITE_PATH', 'UPLOAD_DIR', 'SESSION_SECRET', 'ADMIN_RESET_PASSWORD', 'PORT', 'BASE_URL', 'DEBUG_MODE', 'SETUP_PIN', 'SERVER_NAME', 'TIMEZONE'];

const SERVER_START_TIMEOUT_MS = 20000;
const POLL_INTERVAL_MS = 100;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Create an empty temporary directory.
 *
 * @param {string} prefix -> Name part of the directory.
 * @returns {string} -> Absolute path of the new directory.
 */
function createTempDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), `dems-${prefix}-`));
}

/**
 * Absolute path inside the repository as a JavaScript string literal,
 * ready to be embedded in a snippet passed to runNode().
 *
 * @param {string} relativePath -> Path relative to the repository root.
 * @returns {string} -> Quoted absolute path.
 */
function repoPath(relativePath) {
    return JSON.stringify(path.join(REPO_ROOT, relativePath));
}

/**
 * Copy of process.env without DEMS settings, merged with `env`.
 *
 * @param {Object} env -> Variables the test wants to set.
 * @returns {Object} -> Environment for a child process.
 */
function cleanEnv(env = {}) {
    const base = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        !LEAKING_KEYS.includes(key) && !LEAKING_PREFIXES.some(prefix => key.startsWith(prefix))));
    // The update check (utils/updateCheck.js) would ask GitHub; a test switches it on itself
    return { ...base, UPDATE_CHECK: 'false', ...env };
}

/**
 * Run a JavaScript snippet in a fresh Node process.
 *
 * The process runs in an empty temp directory, so dotenv finds no .env file
 * and the developer's own configuration cannot influence the result.
 *
 * @param {string} code -> JavaScript to run with `node -e`.
 * @param {Object} env -> Variables to set for the process.
 * @returns {Object} -> spawnSync result with `status`, `stdout`, `stderr`.
 */
function runNode(code, env = {}) {
    return spawnSync(process.execPath, ['-e', code], {
        cwd: createTempDir('run'),
        env: cleanEnv(env),
        encoding: 'utf8',
        timeout: 30000
    });
}

/**
 * Parse the last line of a process output as JSON.
 *
 * @param {string} output -> stdout of a process.
 * @returns {*} -> Parsed value.
 */
function parseLastLine(output) {
    return JSON.parse(output.trim().split('\n').pop());
}

/**
 * Ask the OS for a free TCP port.
 *
 * @returns {Promise<number>} -> Port number.
 */
function getFreePort() {
    return new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.unref();
        probe.on('error', reject);
        probe.listen(0, '127.0.0.1', () => {
            const { port } = probe.address();
            probe.close(() => resolve(port));
        });
    });
}

/**
 * Start server.js or dev/start.js as a child process.
 *
 * Resolves once GET /healthz answers. Like runNode(), the process runs in an
 * empty temp directory so a local .env cannot interfere.
 *
 * @param {string} entry -> Entry file relative to the repository root.
 * @param {Object} env -> Extra environment variables.
 * @returns {Promise<Object>} -> `{ baseUrl, output(), waitForOutput(text), stop() }`.
 */
async function startServer(entry, env = {}) {
    // Older checkouts used during the 3.10 upgrade rehearsal predate the IPC handshake.
    const legacy = entry.startsWith('..' + path.sep);
    let port = legacy ? await getFreePort() : 0;
    const child = spawn(process.execPath, [path.join(REPO_ROOT, entry)], {
        cwd: createTempDir('server'),
        env: cleanEnv({ ...env, PORT: String(port) }),
        stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    });
    child.on('message', data => {
        if (data?.type === 'dems-listening' && Number.isInteger(data.port)) port = data.port;
    });

    let output = '';
    let exitCode = null;
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('exit', code => { exitCode = code; });

    let baseUrl;
    const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
    for (;;) {
        if (exitCode !== null) {
            throw new Error(`Server beendet mit Code ${exitCode}:\n${output}`);
        }
        if (Date.now() > deadline) {
            child.kill();
            throw new Error(`Server nicht erreichbar:\n${output}`);
        }
        try {
            if (port) {
                baseUrl = `http://127.0.0.1:${port}`;
                if ((await fetch(`${baseUrl}/healthz`)).ok) break;
            }
        } catch {
            // not listening yet
        }
        await sleep(POLL_INTERVAL_MS);
    }

    return {
        baseUrl,
        output: () => output,
        async waitForOutput(text, timeoutMs = 3000) {
            const waitUntil = Date.now() + timeoutMs;
            while (!output.includes(text)) {
                if (Date.now() > waitUntil) {
                    throw new Error(`"${text}" nicht in der Server-Ausgabe:\n${output}`);
                }
                await sleep(50);
            }
        },
        stop: () => new Promise(resolve => {
            if (exitCode !== null) return resolve();
            child.once('exit', () => resolve());
            child.kill();
        })
    };
}

/**
 * Minimal HTTP client with a cookie jar -> behaves like one browser.
 *
 * @param {string} baseUrl -> Base URL of the server.
 * @returns {Object} -> `{ request(path, options), send(method, path, body), cookie(name) }`.
 */
function createClient(baseUrl) {
    const cookies = new Map();

    async function request(pathname, options = {}) {
        const headers = { ...(options.headers || {}) };
        if (cookies.size > 0) {
            headers.cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
        }
        const res = await fetch(baseUrl + pathname, { redirect: 'manual', ...options, headers });
        for (const setCookie of res.headers.getSetCookie()) {
            const [pair] = setCookie.split(';');
            const separator = pair.indexOf('=');
            cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
        }
        return res;
    }

    /** Send a JSON request carrying the CSRF token of the current session. */
    async function send(method, pathname, body) {
        const { token } = await (await request('/api/csrf-token')).json();
        return request(pathname, {
            method,
            headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
            body: body === undefined ? undefined : JSON.stringify(body)
        });
    }

    return { request, send, cookie: (name) => cookies.get(name) };
}

/**
 * Discord interaction double that records every answer in call order.
 * `answered` resolves with the first answer that is not a defer.
 *
 * @param {Object} options -> `{ kind: 'button'|'select'|'command'|'modal'|'autocomplete', customId, userId, commandName, eventOption, focused, values, roles, permissions }`; `permissions` is the member's discord.js PermissionsBitField (`memberPermissions`); a modal answers every field empty, an autocomplete reads `focused` as the typed text, `showModal` counts as an answer.
 * @returns {Object} -> The fake interaction.
 */
function createFakeInteraction({ kind, customId, userId, commandName, eventOption, focused = '', values = [], roles = null, permissions = null }) {
    const calls = [];
    let resolveAnswered;
    const answered = new Promise(resolve => { resolveAnswered = resolve; });
    const interaction = {
        customId, commandName, values, calls, answered,
        user: { id: userId, username: userId, globalName: userId },
        member: roles ? { roles, displayName: userId } : null,
        memberPermissions: permissions,
        deferred: false,
        replied: false,
        options: { getString: () => eventOption, getFocused: () => focused },
        isAutocomplete: () => kind === 'autocomplete',
        isModalSubmit: () => kind === 'modal',
        fields: { getTextInputValue: () => '', getStringSelectValues: () => [], getField: () => null },
        isStringSelectMenu: () => kind === 'select',
        isButton: () => kind === 'button',
        isChatInputCommand: () => kind === 'command',
        async deferUpdate() { calls.push(['deferUpdate']); interaction.deferred = true; },
        async deferReply(payload) { calls.push(['deferReply', payload]); interaction.deferred = true; },
        async update(payload) { calls.push(['update', payload]); interaction.replied = true; resolveAnswered(); },
        async reply(payload) { calls.push(['reply', payload]); interaction.replied = true; resolveAnswered(); },
        async editReply(payload) { calls.push(['editReply', payload]); resolveAnswered(); },
        async respond(choices) { calls.push(['respond', choices]); resolveAnswered(); },
        async showModal(modal) { calls.push(['showModal', modal]); resolveAnswered(); }
    };
    return interaction;
}

/**
 * Emit an interaction on the bot client and wait for its first answer.
 *
 * @param {Object} client -> The discord.js client of bot.js.
 * @param {Object} interaction -> Result of createFakeInteraction().
 * @param {number} [timeoutMs] -> Give up after this time.
 * @returns {Promise<void>}
 */
async function dispatchInteraction(client, interaction, timeoutMs = 3000) {
    client.emit('interactionCreate', interaction);
    await Promise.race([
        interaction.answered,
        new Promise((_, reject) => setTimeout(() => reject(new Error('no answer')), timeoutMs))
    ]);
}

/**
 * Register a fake element for every `id="…"` in an HTML string.
 *
 * @param {Map<string, Object>} registry -> Elements reachable through getElementById.
 * @param {string} html -> HTML source.
 */
function registerHtmlIds(registry, html) {
    for (const [tag, id] of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
        const classNames = (tag.match(/\bclass="([^"]*)"/) || ['', ''])[1].split(/\s+/).filter(Boolean);
        registry.set(id, createFakeElement(registry, id, classNames));
    }
}

/**
 * Whether a fake element is hidden, the way the page decides it: an inline
 * display of none, or the start state .is-hidden that no inline display overrides.
 *
 * @param {Object} element -> Fake element of loadFrontendApp().
 * @returns {boolean}
 */
function isHidden(element) {
    return element.style.display === 'none' || (element.style.display === '' && element.classList.contains('is-hidden'));
}

/**
 * Element double with the few properties app.js touches. Assigning
 * innerHTML registers the ids it contains, like a real DOM would.
 *
 * @param {Map<string, Object>} registry -> Elements reachable through getElementById.
 * @param {string} [id] -> Element id.
 * @param {string[]} [classNames] -> Classes of the element in the markup, e.g. the start state `is-hidden`.
 * @returns {Object} -> The fake element.
 */
function createFakeElement(registry, id = '', classNames = []) {
    const classes = new Set(classNames);
    const register = (child) => { if (child.id) registry.set(child.id, child); return child; };
    const listeners = new Map();
    const attributes = new Map();
    let html = '';
    return {
        id, textContent: '', className: '', value: '', disabled: false,
        style: { display: '' }, dataset: {},
        get innerHTML() { return html; },
        set innerHTML(value) { html = String(value); registerHtmlIds(registry, html); },
        classList: {
            add: (...names) => names.forEach(name => classes.add(name)),
            remove: (...names) => names.forEach(name => classes.delete(name)),
            toggle: (name, force = !classes.has(name)) => (force ? classes.add(name) : classes.delete(name), force),
            contains: (name) => classes.has(name)
        },
        addEventListener(type, listener) { listeners.set(type, [...(listeners.get(type) || []), listener]); },
        removeEventListener() {},
        /** Run the listeners of `type` once and forget them, like { once: true }. */
        dispatch(type) {
            const waiting = listeners.get(type) || [];
            listeners.delete(type);
            for (const listener of waiting) listener({ type });
        },
        /** Calls of focus() and scrollIntoView(), e.g. [['scrollIntoView', { block: 'center' }], ['focus']]. */
        calls: [],
        focus() { this.calls.push(['focus']); },
        scrollIntoView(options) { this.calls.push(['scrollIntoView', options]); },
        setAttribute(name, value) { attributes.set(name, String(value)); },
        getAttribute: (name) => (attributes.has(name) ? attributes.get(name) : null),
        appendChild: register,
        prepend: register,
        /** Take the element out of the page: getElementById no longer finds it (its own id only, not the ids inside it). */
        remove() { if (this.id && registry.get(this.id) === this) registry.delete(this.id); },
        insertAdjacentElement: (_position, child) => register(child),
        // Not laid out: no box, no offset parent (a hidden element in a browser)
        offsetParent: null,
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
        querySelector: () => null,
        querySelectorAll: () => []
    };
}

const FRONTEND_DIR = path.join(REPO_ROOT, 'public', 'js');

/**
 * Source of every frontend module, for text checks across the whole SPA.
 *
 * @returns {Array<{ file: string, source: string }>} -> One entry per file below public/js (path with /), sorted.
 */
function frontendSources() {
    return fs.readdirSync(FRONTEND_DIR, { recursive: true })
        .filter(file => file.endsWith('.js'))
        .sort()
        .map(file => ({ file: file.split(path.sep).join('/'), source: fs.readFileSync(path.join(FRONTEND_DIR, file), 'utf8') }));
}

/**
 * Link and evaluate the ES modules reachable from `entryFile` inside a vm
 * context. Every call builds new module instances, so module state never
 * leaks from one test into the next. Needs node --experimental-vm-modules
 * (npm test sets it).
 *
 * @param {string} entryFile -> Absolute path of the entry module.
 * @param {Object} context -> vm context with the page globals.
 * @returns {Promise<Map<string, Object>>} -> Module namespace by path relative to the entry's folder (with /).
 */
async function loadFrontendModules(entryFile, context, extraEntries = []) {
    if (typeof vm.SourceTextModule !== 'function') {
        throw new Error('Frontend tests load ES modules and need node --experimental-vm-modules; run them with npm test');
    }
    const root = path.dirname(entryFile);
    const modules = new Map();
    const load = (file) => {
        if (!modules.has(file)) {
            modules.set(file, new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), { identifier: file, context }));
        }
        return modules.get(file);
    };
    // Extra entries (modules the app imports with import(), e.g. the dev panel) share the module instances
    for (const file of [entryFile, ...extraEntries]) {
        const entry = load(file);
        await entry.link((specifier, referrer) => load(path.resolve(path.dirname(referrer.identifier), specifier)));
        await entry.evaluate();
    }
    return new Map([...modules].map(([file, module]) => [path.relative(root, file).split(path.sep).join('/'), module.namespace]));
}

/**
 * Load the frontend ES modules (public/js/main.js) into a fresh node:vm
 * context with a fake DOM built from the ids in public/index.html. `fetch`
 * answers from `routes`: a value is
 * sent as JSON body, a function (called with the fetch options) may return a value or a promise of one,
 * httpAnswer(status, body) answers with another status,
 * unknown URLs answer 404; every call is recorded in `requests`. Toasts are
 * recorded instead of shown, so a test can assert that no error was swallowed
 * by a catch block. document listeners are recorded; fire(type) runs them,
 * e.g. fire('DOMContentLoaded') for the whole startup.
 *
 * @param {Object<string, *>} routes -> URL → JSON body or () => body.
 * @param {Object} [options] -> Harness options.
 * @param {Object<string, string>} [options.storage] -> Initial localStorage entries.
 * @param {boolean|string} [options.confirm] -> Answer of the confirm dialog: true (default) confirms, false dismisses, 'too-early' clicks the confirm button while the dialog still fades in and dismisses it afterwards.
 * @param {Object<string, string>|'throws'} [options.storage] -> Initial localStorage entries; 'throws' gives a storage whose every method throws a SecurityError (blocked site data).
 * @param {boolean|string} [options.confirm] -> Answer of the confirm dialog: true (default) confirms, false dismisses, 'too-early' clicks the confirm button while the dialog still fades in and dismisses it afterwards.
 * @param {boolean} [options.reducedMotion] -> true answers matchMedia('(prefers-reduced-motion: reduce)') with a match.
 * @param {boolean} [options.prefersLight] -> true answers matchMedia('(prefers-color-scheme: light)') with a match.
 * @param {boolean} [options.wide] -> true answers matchMedia('(min-width: 1200px)') with a match (event editor with the preview column).
 * @param {boolean} [options.timers] -> true keeps setTimeout callbacks and runs them with `advance(ms)` of the result; by default timeouts never fire.
 * @param {boolean} [options.animationFrames] -> true runs requestAnimationFrame callbacks at once; by default they never run.
 * @param {boolean} [options.devPanel] -> true also loads public/js/dev/panel.js, which the app imports only in dev mock mode.
 * A route may also answer with streamAnswer(chunks, { status }) for a streamed body (event stream).
 * @returns {Promise<Object>} -> `{ app, state, element, toasts, dialogs, requests, location, fire, root, setSystemLight, window }`: window is the vm context (the page globals: a test may replace `marked` or `DOMPurify` there); app holds every export of every module, state is core/state.js (`state.currentUser = persona` logs a user in), element(id) returns the fake element or null, toasts lists the shown messages, dialogs lists the confirm dialogs shown (`{ text, label, danger }`; the dialog answers at once), requests the fetch calls `{ url, method, headers, body }`, location is window.location, fire(type) runs the recorded document listeners, root is document.documentElement, setSystemLight(bool) changes the system colour scheme and tells the matchMedia listeners.
 */
async function loadFrontendApp(routes, { storage = {}, confirm = true, reducedMotion = false, prefersLight = false, animationFrames = false, wide = false, timers = false, devPanel = false } = {}) {
    const registry = new Map();
    registerHtmlIds(registry, fs.readFileSync(path.join(REPO_ROOT, 'public', 'index.html'), 'utf8'));
    const toasts = [];
    const dialogs = [];
    const requests = [];
    const historyCalls = [];
    const animations = [];
    const container = createFakeElement(registry);
    const listeners = [];
    const root = createFakeElement(registry);
    const document = {
        documentElement: root,
        styleSheets: [],
        getElementById: (id) => registry.get(id) || null,
        createElement: () => createFakeElement(registry),
        querySelector: () => container,
        querySelectorAll: () => [],
        addEventListener: (type, listener) => listeners.push({ type, listener })
    };
    const createStorage = (initial) => {
        if (initial === 'throws') {
            const blocked = () => { throw new Error('SecurityError: The operation is insecure.'); };
            return { getItem: blocked, setItem: blocked, removeItem: blocked };
        }
        const items = new Map(Object.entries(initial));
        return {
            getItem: (key) => (items.has(key) ? items.get(key) : null),
            setItem: (key, value) => items.set(key, String(value)),
            removeItem: (key) => items.delete(key)
        };
    };
    // An answer reads as JSON or as text (the dev panel's devApi reads text)
    const answer = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
    const fetch = async (url, options = {}) => {
        requests.push({ url, method: options.method || 'GET', headers: options.headers || {}, body: options.body });
        if (!(url in routes)) return answer(404, { error: 'Nicht gefunden' });
        const route = routes[url];
        const body = typeof route === 'function' ? await route(options) : route;
        if (body instanceof HttpAnswer) return answer(body.status, body.body);
        if (body instanceof StreamAnswer) return body.toResponse(options.signal);
        return answer(200, body);
    };
    const noop = () => {};
    const gsap = createGsapRecorder(animations);
    let systemLight = prefersLight;
    const mediaListeners = [];
    const matchMedia = (query) => {
        const answer = () => (/prefers-reduced-motion:\s*reduce/.test(query) && reducedMotion)
            || (/min-width:\s*1200px/.test(query) && wide)
            || (/prefers-color-scheme:\s*light/.test(query) && systemLight)
            || (/prefers-color-scheme:\s*dark/.test(query) && !systemLight);
        return {
            media: query,
            get matches() { return answer(); },
            addEventListener: (type, listener) => mediaListeners.push({ query, type, listener }),
            removeEventListener: noop
        };
    };
    // Timeouts that wait for advance(); only with the option `timers`
    let clock = 0;
    let timerId = 0;
    const waiting = new Map();
    const setTimer = (callback, delay = 0) => {
        if (!timers) return 0;
        waiting.set(++timerId, { callback, at: clock + Number(delay || 0) });
        return timerId;
    };
    const clearTimer = (id) => { waiting.delete(id); };
    /** Let `ms` milliseconds pass: due timeouts run in order, promises they start are awaited. */
    const advance = async (ms) => {
        clock += ms;
        for (;;) {
            const due = [...waiting.entries()].filter(([, entry]) => entry.at <= clock).sort((a, b) => a[1].at - b[1].at)[0];
            if (!due) break;
            waiting.delete(due[0]);
            await due[1].callback();
        }
    };
    const setSystemLight = (light) => {
        systemLight = light;
        for (const entry of mediaListeners.filter(item => item.type === 'change' && /prefers-color-scheme/.test(item.query))) {
            entry.listener({ matches: /light/.test(entry.query) ? light : !light, media: entry.query });
        }
    };
    const context = vm.createContext({
        document, fetch, console,
        // replaceState and location.replace with a hash move the address like the browser does and are
        // recorded in historyCalls (leave guard of the router); no hashchange is fired
        location: { hash: '', search: '', replace: (url) => { historyCalls.push(`replace ${url}`); context.location.hash = url; } },
        history: {
            replaceState: (data, title, url) => {
                if (typeof url !== 'string' || !url.startsWith('#')) return;
                historyCalls.push(`replaceState ${url}`);
                context.location.hash = url;
            },
            pushState: noop
        },
        addEventListener: noop,
        localStorage: createStorage(storage),
        sessionStorage: createStorage({}),
        // isValidBannerUrl() parses with URL, as the browser does
        URL, URLSearchParams, AbortController,
        // Streamed answers (streamAnswer) are decoded like in the browser
        TextDecoder, TextEncoder,
        // The dev panel times its requests (devApi)
        performance,
        setTimeout: setTimer, clearTimeout: clearTimer, setInterval: () => 0, clearInterval: noop,
        matchMedia,
        getComputedStyle: () => ({ getPropertyValue: () => '' }),
        requestAnimationFrame: (callback) => { if (animationFrames) callback(0); return 0; },
        gsap,
        marked: { parse: (text) => text },
        DOMPurify: { sanitize: (text) => text },
        bootstrap: {
            Toast: class {
                constructor(toastEl) { this.toastEl = toastEl; }
                show() { toasts.push(registry.get('toast-message').textContent); }
            },
            Modal: class {
                show() {}
                hide() {}
                static getOrCreateInstance(element) {
                    if (element !== registry.get('confirmModal')) return { show: noop, hide: noop };
                    // The confirm dialog answers at once, like an admin who clicks one of its buttons.
                    // Like Bootstrap, it ignores hide() while it fades in and tells "hide" before "hidden".
                    let fading = false;
                    const close = () => {
                        if (fading) return;
                        element.dispatch('hide.bs.modal');
                        element.dispatch('hidden.bs.modal');
                    };
                    return {
                        show() {
                            const button = registry.get('confirm-modal-ok');
                            dialogs.push({
                                text: registry.get('confirm-modal-text').textContent,
                                label: button.textContent,
                                danger: button.classList.contains('btn-danger')
                            });
                            if (confirm === 'too-early') {
                                // The admin clicks the confirm button during the fade-in and dismisses the dialog afterwards
                                fading = true;
                                button.onclick();
                                fading = false;
                                close();
                            } else if (confirm) button.onclick();
                            else close();
                        },
                        hide: close
                    };
                }
                static getInstance() { return null; }
            }
        },
        // Event wizard widgets
        EasyMDE: class {
            constructor() { this.text = ''; this.codemirror = { refresh: noop }; }
            value(text) { if (text === undefined) return this.text; this.text = text; }
        },
        // Keeps the date it is given, like the real picker; no calendar, no onChange
        flatpickr: () => {
            const picker = {
                selectedDates: [],
                setDate(value) { picker.selectedDates = value ? [new Date(value)] : []; },
                clear() { picker.selectedDates = []; }
            };
            return picker;
        }
    });
    context.window = context;
    const app = {};
    const extraEntries = devPanel ? [path.join(FRONTEND_DIR, 'dev', 'panel.js')] : [];
    for (const [file, namespace] of await loadFrontendModules(path.join(FRONTEND_DIR, 'main.js'), context, extraEntries)) {
        for (const [name, value] of Object.entries(namespace)) {
            if (name in app) throw new Error(`${name} is exported twice (${file})`);
            app[name] = value;
        }
    }
    const fire = (type) => listeners.filter(entry => entry.type === type).forEach(entry => entry.listener({ type }));
    return { app, state: app.state, element: (id) => registry.get(id) || null, toasts, dialogs, requests, historyCalls, advance, animations, location: context.location, localStorage: context.localStorage, fire, root, setSystemLight, window: context };
}

/** Answer of a loadFrontendApp() route with its own status, e.g. an API error. */
class HttpAnswer {
    constructor(status, body) {
        this.status = status;
        this.body = body;
    }
}

/**
 * Route answer with a status other than 200 for loadFrontendApp().
 *
 * @param {number} status -> HTTP status.
 * @param {*} body -> JSON body.
 * @returns {HttpAnswer}
 */
function httpAnswer(status, body) {
    return new HttpAnswer(status, body);
}

/** Answer of a loadFrontendApp() route whose body arrives in chunks; see streamAnswer(). */
class StreamAnswer {
    constructor(chunks, status) {
        this.chunks = chunks;
        this.status = status;
    }

    /**
     * The fetch response for one request.
     *
     * @param {AbortSignal} [signal] -> Signal of the request: aborting it rejects the pending and every later read().
     * @returns {Object} -> `{ ok, status, headers: { get }, body: { getReader }, json }`.
     */
    toResponse(signal) {
        const encoder = new TextEncoder();
        const queue = [...this.chunks];
        const abortError = () => Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
        const aborted = new Promise((_, reject) => {
            if (signal) signal.addEventListener('abort', () => reject(abortError()), { once: true });
        });
        aborted.catch(() => {});
        const bytes = (chunk) => (typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
        const ok = this.status < 400;
        return {
            ok,
            status: this.status,
            headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? (ok ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8') : null) },
            body: {
                getReader: () => ({
                    async read() {
                        if (signal && signal.aborted) throw abortError();
                        if (queue.length === 0) return { done: true, value: undefined };
                        const chunk = await Promise.race([queue.shift(), aborted]);
                        return { done: false, value: bytes(chunk) };
                    },
                    async cancel() { queue.length = 0; },
                    releaseLock() {}
                })
            },
            json: async () => JSON.parse((await Promise.all(this.chunks)).map(chunk => (typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))).join(''))
        };
    }
}

/**
 * Route answer with a streamed body for loadFrontendApp(), like a fetch Response
 * whose body is read with `response.body.getReader()`.
 *
 * Each chunk is one read(): a string goes out as UTF-8 bytes, a Uint8Array as
 * it is (so a test can split a multi-byte character), a promise of either holds
 * the stream at that point until it resolves. Aborting the request's signal
 * rejects the waiting and every later read() with an AbortError. `headers.get('content-type')`
 * answers `text/event-stream` for a status below 400, else JSON; `json()` parses
 * the joined chunks (an error answer).
 *
 * @param {Array<string|Uint8Array|Promise<string|Uint8Array>>} chunks -> Body parts in order.
 * @param {Object} [options] -> `{ status = 200 }`.
 * @returns {StreamAnswer}
 */
function streamAnswer(chunks, { status = 200 } = {}) {
    return new StreamAnswer(chunks, status);
}

/**
 * A gsap double that records every call instead of animating. Tweens finish
 * at once (their onComplete runs right away); a timeline calls its own
 * onComplete in a microtask, after the caller has added its steps.
 *
 * @param {Array<Object>} animations -> Receives `{ method, targets, vars, fromVars }` per call.
 * @returns {Object} -> to/from/fromTo/set, timeline, killTweensOf, delayedCall.
 */
function createGsapRecorder(animations) {
    const tween = { kill() {} };
    const record = (method) => (targets, first, second) => {
        const entry = method.endsWith('fromTo')
            ? { method, targets, fromVars: first, vars: second }
            : { method, targets, vars: first };
        animations.push(entry);
        if (!method.endsWith('set') && entry.vars && typeof entry.vars.onComplete === 'function') entry.vars.onComplete();
        return tween;
    };
    const timeline = (options = {}) => {
        const steps = {};
        for (const method of ['to', 'from', 'fromTo', 'set']) {
            const add = record(`timeline.${method}`);
            steps[method] = (...args) => { add(...args); return steps; };
        }
        steps.add = (step) => { if (typeof step === 'function') step(); return steps; };
        steps.addLabel = () => steps;
        steps.call = (fn) => { if (typeof fn === 'function') fn(); return steps; };
        steps.kill = () => {};
        if (typeof options.onComplete === 'function') Promise.resolve().then(options.onComplete);
        return steps;
    };
    return {
        to: record('to'),
        from: record('from'),
        fromTo: record('fromTo'),
        set: record('set'),
        timeline,
        killTweensOf: (targets) => { animations.push({ method: 'killTweensOf', targets }); },
        delayedCall: (delay, fn) => { animations.push({ method: 'delayedCall', vars: { delay }, fn }); return tween; }
    };
}

const STUDIO_PAGE_DIR = path.join(REPO_ROOT, 'scripts', 'studio', 'public');

/**
 * Source of every file of the plugin studio page (its own CSP forbids inline handlers and our inline styles too).
 *
 * @returns {Array<{ file: string, source: string }>} -> One entry per .js/.html file, path from the repo root with /, sorted.
 */
function studioPageSources() {
    return fs.readdirSync(STUDIO_PAGE_DIR, { recursive: true })
        .filter(file => /\.(js|html)$/.test(file))
        .sort()
        .map(file => ({
            file: `scripts/studio/public/${file.split(path.sep).join('/')}`,
            source: fs.readFileSync(path.join(STUDIO_PAGE_DIR, file), 'utf8')
        }));
}

module.exports = {
    REPO_ROOT,
    createTempDir,
    repoPath,
    cleanEnv,
    runNode,
    parseLastLine,
    startServer,
    createClient,
    createFakeInteraction,
    dispatchInteraction,
    loadFrontendApp,
    httpAnswer,
    streamAnswer,
    loadFrontendModules,
    frontendSources,
    studioPageSources,
    isHidden
};
