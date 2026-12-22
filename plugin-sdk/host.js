/**
 * Plugin host: the lifecycle of every plugin in one DEMS process.
 *
 * At `start()` it discovers the plugin folders, reads `pluginState` and
 * requires only the `server.js` of plugins that are switched on and
 * confirmed; `register(ctx)` gets a timeout, and one broken plugin never
 * stops the others or the start of DEMS. At runtime it switches plugins on
 * and off (Node cannot unload a module, so switching on again reuses the
 * first registration), builds the admin views, validates settings and
 * deletes plugin data. After an upload it re-reads one custom folder
 * (`reloadPlugin`): a plugin whose code was already required gets runtime
 * `restart` („Neustart nötig“) and cannot be switched on before DEMS
 * restarts; `forgetPlugin` drops a removed folder. All state writes of one
 * plugin go through one promise chain, because `writeState` is a
 * read-merge-write without a transaction.
 */
const fs = require('fs');
const path = require('path');
const { discoverPlugins, readCustomPlugin } = require('./discovery');
const state = require('./state');
const { optionalPlugins } = require('./optional');
const { purgeUserData, wipePluginData } = require('./data');
const { deleteTheme } = require('./theme');
const { createMessageLimiter } = require('./discord');
const { setHookGate, setHookErrorReporter, setHookDirResolver, clearHooks } = require('./hooks');
const { createContext } = require('./context');
const { buildView } = require('./views');
const { PluginHostError } = require('./errors');
const { studioEmit, studioFrame } = require('./studio');

const DEFAULT_REGISTER_TIMEOUT_MS = 5000;
const DEFAULT_DISABLE_TIMEOUT_MS = 2000;
const MAX_ERROR_LENGTH = 500;
const MAX_SETTING_LENGTH = 4000;
const SNOWFLAKE = /^\d{17,20}$/;

const MESSAGES = {
    notFound: 'Plugin nicht gefunden.',
    cannotEnable: 'Dieses Plugin kann nicht eingeschaltet werden.',
    safeMode: 'Abgesicherter Modus aktiv – Plugins lassen sich nicht einschalten.',
    noSettings: 'Für dieses Plugin lassen sich keine Einstellungen speichern.',
    badValues: 'Die Einstellungen müssen ein Objekt sein.',
    restartFirst: 'Starte DEMS neu, bevor du das Plugin wieder einschaltest.',
    switchOffFirst: 'Schalte das Plugin zuerst aus.',
    officialRemove: 'Offizielle Plugins können nicht entfernt werden.',
    replaced: 'Das Plugin wurde inzwischen ersetzt. Prüfe es und schalte es erneut ein.'
};

/** @typedef {import('./views').PluginView} PluginView */

const nowIso = () => new Date().toISOString();
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const errorMessage = err => String((err && err.message) || err || 'Unbekannter Fehler').slice(0, MAX_ERROR_LENGTH);
const seconds = ms => String(ms / 1000).replace('.', ',');

/** Resolve with `promise`, or reject with `message` after `ms`. */
async function withTimeout(promise, ms, message) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
    });
    try {
        return await Promise.race([promise, timeout]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Check one submitted setting value against its schema entry.
 *
 * @returns {unknown} -> The value to store, undefined for "empty" (`null`, `''`).
 */
function checkSetting(setting, raw) {
    const fail = reason => {
        throw new PluginHostError(`„${setting.label}“: ${reason}`);
    };
    if (raw === null) return undefined;
    if (setting.type === 'boolean') {
        if (typeof raw !== 'boolean') fail('Erwartet Ja oder Nein.');
        return raw;
    }
    if (setting.type === 'number') {
        if (raw === '') return undefined;
        if (typeof raw !== 'number' || !Number.isFinite(raw)) fail('Erwartet eine Zahl.');
        return raw;
    }
    if (typeof raw !== 'string') fail('Erwartet einen Text.');
    if (raw.trim() === '') return undefined;
    if (raw.length > MAX_SETTING_LENGTH) fail(`Höchstens ${MAX_SETTING_LENGTH} Zeichen.`);
    if (setting.type === 'select') {
        const values = setting.options.map(option => (typeof option === 'string' ? option : option.value));
        if (!values.includes(raw)) fail('Dieser Wert steht nicht zur Auswahl.');
    }
    if (['channel', 'role', 'category'].includes(setting.type) && !SNOWFLAKE.test(raw)) fail('Erwartet eine Discord-ID.');
    return raw;
}

function checkRequired({ manifest, official }, values) {
    for (const field of manifest.settings) {
        if (!field.required) continue;
        const value = Object.hasOwn(values, field.key) ? values[field.key] : undefined;
        if (value === undefined || checkSetting(field, value) === undefined)
            throw new PluginHostError(`„${field.label}“ ist ein Pflichtfeld.`);
    }
    if (official && manifest.id === 'spielesuche' && values.board && values.board === values.panel)
        throw new PluginHostError('Wähle für Spielersuchen und die Schnellsuche zwei verschiedene Kanäle.');
}

/** Real path of `dir`, or its resolved path while it does not exist. */
function realOrResolved(dir) {
    try {
        return fs.realpathSync(dir);
    } catch {
        // Compare missing upload folders under the same canonical parent (e.g. /tmp on macOS).
        const absolute = path.resolve(dir);
        const parent = path.dirname(absolute);
        return parent === absolute ? absolute : path.join(realOrResolved(parent), path.basename(absolute));
    }
}

/**
 * `customDir`, or undefined when it is the official folder or lies inside it: a plugin
 * found there would count as official, so no custom plugin is read from it.
 *
 * @param {string} officialDir -> Folder of the official plugins.
 * @param {string} [customDir] -> Configured folder of the custom plugins.
 * @returns {string|undefined}
 */
function usableCustomDir(officialDir, customDir) {
    if (!customDir || !officialDir) return customDir;
    const relative = path.relative(realOrResolved(officialDir), realOrResolved(customDir));
    const outside = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
    if (outside) return customDir;
    console.error(`PLUGINS_DIR ${customDir} is the official plugin folder or lies inside it; custom plugins are not loaded and uploads are refused.`);
    return undefined;
}

/**
 * Create the plugin host.
 *
 * @param {object} options
 * @param {string} options.officialDir -> Folder of the official plugins (`<app>/plugins`).
 * @param {string} [options.customDir] -> Folder of the custom plugins (`PLUGINS_DIR`); ignored when it is or lies inside `officialDir`.
 * @param {boolean} [options.safeMode=false] -> Load no plugin code at all.
 * @param {boolean} [options.mockMode=false] -> Dev mock mode: official plugins without state start on.
 * @param {string} [options.devPluginId=''] -> Mock mode only: this custom plugin (`plugin dev`) starts on and confirmed.
 * @param {number} [options.registerTimeoutMs=5000]
 * @param {number} [options.disableTimeoutMs=2000] -> Per `onDisable` callback.
 * @param {(file: string) => object} [options.requireModule=require] -> Loads a plugin's `server.js`.
 * @example
 * const host = createPluginHost({ officialDir: 'plugins', customDir: 'data/plugins' });
 * await host.start();
 * host.list(); // [{ id: 'event-submissions', status: 'off', statusText: 'Aus', ... }]
 */
function createPluginHost({
    officialDir, customDir: configuredCustomDir, safeMode = false, mockMode = false, devPluginId = '',
    registerTimeoutMs = DEFAULT_REGISTER_TIMEOUT_MS, disableTimeoutMs = DEFAULT_DISABLE_TIMEOUT_MS,
    requireModule = require
}) {
    const customDir = usableCustomDir(officialDir, configuredCustomDir);
    const limiter = createMessageLimiter();
    /** @type {import('./discovery').PluginEntry[]} every discovered folder, in discovery order */
    let entries = [];
    /** @type {Map<string, object>} plugin id -> record (discovered plugin or orphaned state entry) */
    const records = new Map();
    /** @type {Map<string, Promise<unknown>>} plugin id -> tail of its state/settings write chain */
    const writeChains = new Map();
    /** @type {Map<string, Promise<unknown>>} plugin id -> tail of its switch chain */
    const switchChains = new Map();
    /** @type {Map<string, number>} plugin id -> switches queued or running in its switch chain */
    const pendingSwitches = new Map();
    /**
     * Ids whose code was required since start. Outlives the record (`deleteData`
     * of an orphan deletes it), because Node's require cache keeps the module.
     */
    const loadedIds = new Set();
    let started = null;

    function chain(chains, id, task) {
        const run = (chains.get(id) || Promise.resolve()).then(task);
        chains.set(id, run.catch(() => {}));
        return run;
    }

    const serializeWrite = (id, task) => chain(writeChains, id, task);

    /** Run `task` on the plugin's switch chain and count it as pending until it settles. */
    function onSwitchChain(id, task) {
        pendingSwitches.set(id, (pendingSwitches.get(id) || 0) + 1);
        return chain(switchChains, id, task).finally(() => {
            const left = pendingSwitches.get(id) - 1;
            if (left > 0) pendingSwitches.set(id, left);
            else pendingSwitches.delete(id);
        });
    }

    /** Apply `patch` to the in-memory state now and store it in order with the plugin's other writes. */
    function persist(record, patch) {
        record.state = { ...state.normalizeState(record.state || {}), ...patch };
        return serializeWrite(record.id, () => state.writeState(record.id, patch));
    }

    /** Set `record.runtime`; a changed value is reported to the studio. */
    function setRuntime(record, value) {
        if (record.runtime === value) return;
        record.runtime = value;
        if ((record.id === 'spielesuche' && record.entry?.official) || record.surfaces.some(row => row.kind === 'site')) {
            require('../utils/siteSignals').signalSite();
        }
        studioEmit('lifecycle', record.id, { status: value });
    }

    function newRecord(id, entry, storedState) {
        return {
            id,
            entry,
            state: storedState,
            runtime: 'off',
            registered: false,
            loadError: '',
            loading: null,
            ctx: null,
            routes: [],
            surfaces: [],
            actions: [],
            disableCallbacks: [],
            profileProvider: null
        };
    }

    const isLoadable = record => Boolean(record.entry && record.entry.manifest && !record.entry.status);

    /** A custom plugin needs a new confirmation when its version or permissions changed. */
    function needsConfirmation(record) {
        const { entry } = record;
        if (entry.official) return false;
        const confirmed = state.normalizeState(record.state || {});
        const known = new Set(confirmed.confirmedPermissions);
        return confirmed.confirmedVersion !== entry.manifest.version
            || entry.manifest.permissions.some(permission => !known.has(permission));
    }

    /**
     * What one ctx shares with the host. Each ctx has its own open flag: a ctx
     * whose register failed stays sealed, also while a retry runs with a new one.
     */
    function contextHost(record, attempt) {
        return {
            limiter,
            routes: record.routes,
            disableCallbacks: record.disableCallbacks,
            isRegistering: () => attempt.open,
            registerSurface: surface => record.surfaces.push(surface),
            hasNavigation: () => record.surfaces.some(row => row.kind === 'navigation'),
            registerAction: action => record.actions.push(action),
            active: () => attempt.ready && records.get(record.id) === record && isEnabled(record.id),
            setSupport(handler) { record.support = handler; },
            setGroups(provider,commands = []) { record.groups = {provide:provider,commands:structuredClone(commands)}; },
            setProfileProvider: provider => { record.profileProvider = provider; },
            recordCollection: async coll => {
                const current = state.normalizeState(record.state || {}).collections;
                if (current.includes(coll)) return;
                await persist(record, { collections: [...current, coll] });
            }
        };
    }

    async function runDisableCallbacks(record) {
        for (const fn of record.disableCallbacks) {
            try {
                await withTimeout(Promise.resolve().then(fn), disableTimeoutMs,
                    `onDisable hat nicht innerhalb von ${seconds(disableTimeoutMs)} s geantwortet.`);
            } catch (err) {
                console.error(`[plugin:${record.id}] onDisable failed: ${errorMessage(err)}`);
            }
        }
    }

    /** Store that the last register attempt worked: an old register error is no longer shown. */
    async function clearLoadError(record) {
        const stored = state.normalizeState(record.state || {});
        if (!stored.lastError && !stored.lastErrorAt) return;
        try {
            await persist(record, { lastError: '', lastErrorAt: '' });
        } catch (err) {
            console.error(`[plugin:${record.id}] Clearing the error failed:`, err.message);
        }
    }

    /**
     * Require `server.js` and run `register(ctx)`. The ctx is built once; only a
     * retry after a failed register gets a fresh one (with fresh route and
     * callback lists), so the failed ctx cannot add anything during the retry.
     */
    async function register(record) {
        const { entry } = record;
        if (record.loadError) {
            record.loadError = '';
            record.routes = [];
            record.disableCallbacks = [];
            record.support = null;
            record.profileProvider = null;
        }
        if (!entry.manifest.server) {
            loadedIds.add(record.id);
            record.registered = true;
            return;
        }
        // register runs again only after a failed attempt, so a working plugin keeps its one ctx
        const attempt = { open: true };
        record.ctx = createContext({ entry, host: contextHost(record, attempt) });
        try {
            loadedIds.add(record.id);
            const mod = requireModule(path.join(entry.dir, entry.manifest.server));
            if (!mod || typeof mod.register !== 'function') throw new Error('server.js exportiert keine Funktion register(ctx).');
            await withTimeout(Promise.resolve().then(() => mod.register(record.ctx)), registerTimeoutMs,
                `register() hat nicht innerhalb von ${seconds(registerTimeoutMs)} s geantwortet.`);
            attempt.ready = true;
            record.registered = true;
        } catch (err) {
            record.loadError = errorMessage(err);
            console.error(`[plugin:${record.id}] register failed: ${record.loadError}`);
            studioEmit('error', record.id, { message: record.loadError, where: 'register', ...studioFrame(err, entry.dir) });
        } finally {
            attempt.open = false;
        }
        if (record.registered) {
            await clearLoadError(record);
            return;
        }
        // Drop what the failed register left behind; switching on again retries with a fresh ctx
        clearHooks(record.id);
        record.routes.length = 0;
        record.surfaces.length = 0;
        record.actions.length = 0;
        record.support = null;
        record.profileProvider = null;
        await runDisableCallbacks(record);
        record.disableCallbacks.length = 0;
        try {
            await persist(record, { lastError: record.loadError, lastErrorAt: nowIso() });
        } catch (err) {
            console.error(`[plugin:${record.id}] Storing the error failed:`, err.message);
        }
    }

    /** Switch a loadable record on: register on first use (or after a failed one), reuse it afterwards. */
    async function load(record) {
        if (!record.registered) {
            if (!record.loading) record.loading = register(record).finally(() => { record.loading = null; });
            await record.loading;
        }
        // A re-read (`restart`) or a forgotten folder while register ran keeps its state
        if (record.runtime === 'restart' || !record.entry) return;
        setRuntime(record, record.registered ? 'on' : 'error');
    }

    /** The plugin under development (`plugin dev`) is trusted by its author: on and confirmed in mock mode. */
    const isDevPlugin = record => mockMode && devPluginId !== '' && record.id === devPluginId && !record.entry.official;

    async function checkActivation(record) {
        const { manifest } = record.entry;
        if (manifest.settings.some(field => field.required)) {
            await serializeWrite(record.id, async () => checkRequired(record.entry, await state.readSettings(record.id)));
        }
    }

    async function startPlugin(record) {
        if (!record.state && record.entry.official && mockMode && !optionalPlugins.has(record.id)) {
            await persist(record, { enabled: true, enabledAt: nowIso(), enabledBy: '' });
        }
        if (isDevPlugin(record) && (!record.state || needsConfirmation(record))) {
            const { manifest } = record.entry;
            await persist(record, {
                enabled: true, enabledAt: nowIso(), enabledBy: '',
                confirmedVersion: manifest.version, confirmedPermissions: [...manifest.permissions]
            });
        }
        if (!record.state || !record.state.enabled) return;
        try {
            await checkActivation(record);
        } catch (error) {
            if (!(error instanceof PluginHostError)) throw error;
            await persist(record, { enabled: false });
            return;
        }
        if (needsConfirmation(record)) {
            setRuntime(record, 'confirm');
            return;
        }
        await load(record);
    }

    async function run() {
        setHookGate(id => isEnabled(id));
        setHookErrorReporter((id, message) => reportError(id, message));
        setHookDirResolver((id) => {
            const record = records.get(id);
            return record && record.entry ? record.entry.dir : '';
        });
        try {
            entries = discoverPlugins({ officialDir, customDir });
        } catch (err) {
            console.error('Plugin discovery failed:', err.message);
        }
        let states = new Map();
        try {
            states = await state.readStates();
        } catch (err) {
            console.error('Reading the plugin state failed:', err.message);
        }
        for (const entry of entries) {
            // A custom folder with an official id is listed as invalid, the official one owns the id
            if (!records.has(entry.id)) records.set(entry.id, newRecord(entry.id, entry, states.get(entry.id) || null));
        }
        for (const [id, storedState] of states) {
            if (!records.has(id)) records.set(id, newRecord(id, null, storedState));
        }
        if (safeMode) return;
        for (const record of records.values()) {
            if (!isLoadable(record)) continue;
            try {
                await startPlugin(record);
            } catch (err) {
                console.error(`[plugin:${record.id}] start failed: ${errorMessage(err)}`);
            }
        }
    }

    /** @returns {Promise<void>} -> Never rejects; a second call returns the first run. */
    function start() {
        if (!started) started = run().catch(err => console.error('Starting the plugins failed:', err));
        return started;
    }

    function isEnabled(id) {
        if (safeMode) return false;
        const record = records.get(id);
        return Boolean(record && record.runtime === 'on');
    }

    /** @returns {PluginView} */
    function viewOf(entry, record) {
        const id = entry ? entry.id : record.id;
        return buildView({ entry, record, safeMode, limitWarning: limiter.warning(id) });
    }

    /** @returns {PluginView[]} -> Discovered plugins in discovery order, then orphaned ones by id. */
    function list() {
        const views = entries.map(entry => {
            const record = records.get(entry.id);
            return viewOf(entry, record && record.entry === entry ? record : null);
        });
        const orphans = [...records.values()].filter(record => !record.entry).sort((a, b) => a.id.localeCompare(b.id));
        return [...views, ...orphans.map(record => viewOf(null, record))];
    }

    function recordOf(id) {
        const record = records.get(id);
        if (!record) throw new PluginHostError(MESSAGES.notFound);
        return record;
    }

    /**
     * Switch a plugin on or off and store it. Switching on a custom plugin
     * confirms its current version and permissions. Safe mode refuses only
     * switching on: switching off is the way out of a plugin that breaks the
     * start, and runs no plugin code (nothing was registered).
     *
     * @returns {Promise<PluginView>}
     */
    async function setEnabled(id, enabled, { adminId = '' } = {}) {
        const record = recordOf(id);
        if (safeMode && enabled) throw new PluginHostError(MESSAGES.safeMode);
        if (!isLoadable(record)) throw new PluginHostError(MESSAGES.cannotEnable);
        if (enabled && record.runtime === 'restart') throw new PluginHostError(MESSAGES.restartFirst);
        // Switching on confirms what the admin saw: not a folder that was replaced meanwhile
        const entryAtCall = record.entry;
        return onSwitchChain(id, async () => {
            // Checked again: the folder may have been removed, re-read or forgotten while this switch waited
            if (records.get(id) !== record) throw new PluginHostError(MESSAGES.notFound);
            if (!isLoadable(record)) throw new PluginHostError(MESSAGES.cannotEnable);
            if (enabled && record.entry !== entryAtCall) throw new PluginHostError(MESSAGES.replaced);
            if (enabled && record.runtime === 'restart') throw new PluginHostError(MESSAGES.restartFirst);
            const { manifest, official } = record.entry;
            if (enabled) {
                await checkActivation(record);
                const patch = { enabled: true, enabledAt: nowIso(), enabledBy: String(adminId || '') };
                if (!official) {
                    patch.confirmedVersion = manifest.version;
                    patch.confirmedPermissions = [...manifest.permissions];
                }
                await persist(record, patch);
                await load(record);
            } else {
                await persist(record, { enabled: false });
                const wasOn = record.runtime === 'on';
                // New code on disk next to the old required module stays „Neustart nötig“
                if (record.runtime !== 'restart') setRuntime(record, 'off');
                if (wasOn) await runDisableCallbacks(record);
            }
            return viewOf(record.entry, record);
        });
    }

    /** @returns {Set<string>} -> Ids of the discovered official plugins. */
    const officialIds = () => new Set(entries.filter(entry => entry.official).map(entry => entry.id));

    /**
     * The plugin's code was required since start (also when its record was
     * deleted since), or a plugin without `server.js` was switched on. A
     * failed register counts too: a module that throws at top level is evicted
     * from Node's require cache, but one whose `register` failed stays there,
     * and `restart` is the conservative answer for both.
     */
    function wasLoaded(id) {
        const record = records.get(id);
        return loadedIds.has(id) || Boolean(record && (record.registered || record.ctx !== null));
    }

    /** Re-reading or forgetting a folder must wait until the plugin is off and no switch runs. */
    function refuseWhileBusy(id) {
        const record = records.get(id);
        if (pendingSwitches.has(id) || (record && (isEnabled(id) || record.loading))) {
            throw new PluginHostError(MESSAGES.switchOffFirst);
        }
    }

    /** Official entries in discovery order, then the custom ones sorted by id (like `discoverPlugins`). */
    function withCustomEntry(id, entry) {
        const custom = entries.filter(item => !item.official && item.id !== id);
        if (entry) custom.push(entry);
        custom.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        return [...entries.filter(item => item.official), ...custom];
    }

    /** `<customDir>/<id>/plugin.json`, or `''` for an official id or one that is no plain folder name. */
    function customManifestFile(id) {
        const plainName = typeof id === 'string' && id !== '' && !id.startsWith('.') && path.basename(id) === id;
        if (!customDir || !plainName || officialIds().has(id)) return '';
        return path.join(customDir, id, 'plugin.json');
    }

    function assertCustomFolder(id) {
        const manifestFile = customManifestFile(id);
        if (!manifestFile || !fs.existsSync(manifestFile)) throw new PluginHostError(MESSAGES.notFound);
    }

    /** Refusal inside the switch chain: earlier switches are done, so only on/registering counts. */
    function refuseWhileRunning(record) {
        if (record && (isEnabled(record.id) || record.loading)) throw new PluginHostError(MESSAGES.switchOffFirst);
    }

    /** Take the re-read folder into `entries` and the record (checks done by the caller). */
    function applyReload(id) {
        const entry = readCustomPlugin(customDir, id, officialIds());
        entries = withCustomEntry(id, entry);
        const record = records.get(id);
        if (!record) {
            const created = newRecord(id, entry, null);
            records.set(id, created);
            if (wasLoaded(id)) setRuntime(created, 'restart');
        } else {
            setRuntime(record, wasLoaded(id) ? 'restart' : 'off');
            record.entry = entry;
        }
        return viewOf(entry, records.get(id));
    }

    /**
     * Re-read one custom plugin folder (sync building block of `replacePlugin`).
     * A plugin whose code was loaded gets runtime `restart`; any other one is
     * (again) `off` with the usual state rules. Official ids are never re-read.
     *
     * @returns {PluginView}
     * @throws {PluginHostError} -> `notFound` for an official id, no plain folder name or a folder without
     *   `plugin.json`; `switchOffFirst` while the plugin is on or a switch is queued or running.
     */
    function reloadPlugin(id) {
        assertCustomFolder(id);
        refuseWhileBusy(id);
        return applyReload(id);
    }

    /**
     * Write a plugin folder (install or replace, e.g. `installPackage`) and
     * re-read it, on the plugin's switch chain: no switch-on can run between
     * the check and the write, and a switch-on queued behind it is refused.
     * A plugin stored on (but failed or waiting for confirmation) is stored
     * off, so the new code needs a new switch-on.
     *
     * @param {string} id
     * @param {() => Promise<unknown>} writeFn -> Writes `<customDir>/<id>`; when it throws, the host stays unchanged.
     * @returns {Promise<PluginView>}
     * @throws {PluginHostError} -> `notFound` (official id, bad name, no `plugin.json` after the write);
     *   `switchOffFirst` while the plugin is on or registering, then `writeFn` is not called.
     * @example
     * await host.replacePlugin('feedback-plus', () => installPackage(buffer, { customDir: host.customDir, replace: true }));
     */
    async function replacePlugin(id, writeFn) {
        if (!customManifestFile(id)) throw new PluginHostError(MESSAGES.notFound);
        return onSwitchChain(id, async () => {
            const previous = records.get(id);
            refuseWhileRunning(previous);
            // Disable before swapping files. Even a failed or unconfirmed plugin might be stored on.
            const wasEnabled = previous?.state?.enabled;
            if (wasEnabled) {
                await serializeWrite(id, () => state.writeState(id, { enabled: false }));
                previous.state.enabled = false;
            }
            try {
                await writeFn();
            } catch (error) {
                if (wasEnabled) await persist(previous, { enabled: true });
                throw error;
            }
            assertCustomFolder(id);
            applyReload(id);
            const record = records.get(id);
            return viewOf(record.entry, record);
        });
    }

    /** Drop a custom entry; a record with state stays as orphan (checks done by the caller). */
    function applyForget(id) {
        const record = records.get(id);
        entries = withCustomEntry(id, null);
        if (!record || !record.entry || record.entry.official) return;
        if (record.state) {
            record.entry = null;
            setRuntime(record, 'off');
        } else {
            // A switch still holding this record sees it as gone
            record.entry = null;
            records.delete(id);
        }
    }

    /**
     * Forget a removed custom folder (sync building block of `removePlugin`).
     * With a stored state the plugin stays as orphan (its collections are
     * needed by „Daten löschen“ and `purgeUser`).
     *
     * @throws {PluginHostError} -> `switchOffFirst` while the plugin is on or a switch is queued or running.
     */
    function forgetPlugin(id) {
        const record = records.get(id);
        if (!record || (record.entry && !record.entry.official)) refuseWhileBusy(id);
        applyForget(id);
    }

    /**
     * Remove a custom plugin folder and forget it, on the plugin's switch chain.
     *
     * @param {string} id
     * @param {() => Promise<unknown>} removeFn -> Deletes `<customDir>/<id>`; when it throws, the host stays unchanged.
     * @returns {Promise<PluginView|null>} -> The orphan view (state kept), or null when the plugin is gone.
     * @throws {PluginHostError} -> `officialRemove`, `notFound` (unknown or already orphaned),
     *   `switchOffFirst` while on or registering; `removeFn` is then not called.
     */
    async function removePlugin(id, removeFn) {
        return onSwitchChain(id, async () => {
            if (officialIds().has(id)) throw new PluginHostError(MESSAGES.officialRemove);
            const record = records.get(id);
            if (!record || !record.entry) throw new PluginHostError(MESSAGES.notFound);
            refuseWhileRunning(record);
            await removeFn();
            applyForget(id);
            const left = records.get(id);
            return left ? viewOf(null, left) : null;
        });
    }

    /** Store a runtime error of a plugin (route, hook); the plugin stays on. */
    function reportError(id, message) {
        const record = records.get(id);
        if (!record) return;
        persist(record, { lastError: errorMessage(message), lastErrorAt: nowIso() })
            .catch(err => console.error(`[plugin:${id}] Storing the error failed:`, err.message));
    }

    /** @returns {Promise<object>} -> Setting values by key; secrets only as `{ set: boolean }`. */
    async function readPublicSettings(id) {
        const record = recordOf(id);
        const schema = record.entry && record.entry.manifest ? record.entry.manifest.settings : [];
        const stored = await state.readSettings(id);
        const values = {};
        for (const setting of schema) {
            if (setting.type === 'secret') {
                values[setting.key] = { set: typeof stored[setting.key] === 'string' && stored[setting.key] !== '' };
            } else if (Object.hasOwn(stored, setting.key)) {
                values[setting.key] = stored[setting.key];
            }
        }
        return values;
    }

    /**
     * Validate and store setting values. A key left out (or `undefined`) keeps
     * its stored value, `null`/`''` clears it, unknown keys are dropped.
     *
     * @throws {PluginHostError} -> German message naming the bad field.
     */
    async function saveSettings(id, values, prepare) {
        const record = recordOf(id);
        const manifest = record.entry && record.entry.manifest;
        if (!manifest) throw new PluginHostError(MESSAGES.noSettings);
        if (!isPlainObject(values)) throw new PluginHostError(MESSAGES.badValues);
        await serializeWrite(id, async () => {
            const current = await state.readSettings(id);
            const next = {};
            for (const setting of manifest.settings) {
                const raw = Object.hasOwn(values, setting.key) ? values[setting.key] : undefined;
                const value = raw === undefined ? current[setting.key] : checkSetting(setting, raw);
                if (value !== undefined) next[setting.key] = value;
            }
            // Only trusted host callers supply this hook. Validate both the input
            // and generated IDs inside the same per-plugin write queue.
            if (prepare) {
                const generated = await prepare({ ...next });
                for (const setting of manifest.settings) {
                    if (Object.hasOwn(generated, setting.key)) next[setting.key] = checkSetting(setting, generated[setting.key]);
                }
            }
            checkRequired(record.entry, next);
            await state.writeSettings(id, next);
            if (!record.state) {
                // A state entry makes the settings findable when the folder disappears (orphaned)
                record.state = state.normalizeState({});
                await state.writeState(id, {});
            }
        });
    }

    /**
     * Delete a plugin's documents and settings; an orphaned plugin loses its state entry too.
     *
     * @returns {Promise<number>} -> Deleted documents.
     */
    async function deleteData(id) {
        const record = recordOf(id);
        return serializeWrite(id, async () => {
            const collections = state.normalizeState(record.state || {}).collections;
            const deleted = await wipePluginData(id, collections);
            await deleteTheme(id);
            await state.deleteSettings(id);
            if (!record.entry) {
                await state.deleteState(id);
                records.delete(id);
            }
            return deleted;
        });
    }

    /** @returns {Promise<number>} -> Deleted documents with `userId` of the member, over all plugins. */
    async function purgeUser(userId) {
        const collectionsByPlugin = new Map();
        for (const [id, record] of records) {
            const { collections } = state.normalizeState(record.state || {});
            if (collections.length) collectionsByPlugin.set(id, collections);
        }
        const count = await purgeUserData(userId, collectionsByPlugin);
        if (records.get('spielesuche')?.entry?.official && !isEnabled('spielesuche') && collectionsByPlugin.has('spielesuche')) {
            await require('./gameSources').purgeInactiveGames(userId);
        }
        return count;
    }

    /** Delete the data and settings of every plugin; `pluginState` stays. @returns {Promise<number>} */
    async function wipeAllData() {
        let deleted = 0;
        for (const [id, record] of records) {
            if (record.state?.enabled && isLoadable(record) && record.entry.manifest.settings.some(field => field.required))
                await setEnabled(id, false);
            deleted += await serializeWrite(id, async () => {
                const count = await wipePluginData(id, state.normalizeState(record.state || {}).collections);
                await deleteTheme(id);
                await state.deleteSettings(id);
                return count;
            });
        }
        return deleted;
    }

    return {
        start,
        /** @returns {boolean} -> `PLUGINS_SAFE_MODE`: no plugin code runs, no plugin can be switched on. */
        get safeMode() {
            return safeMode;
        },
        /** @returns {string|undefined} -> `PLUGINS_DIR`, the folder uploads install into; undefined when it is unusable. */
        get customDir() {
            return customDir;
        },
        officialIds,
        wasLoaded,
        reloadPlugin,
        forgetPlugin,
        replacePlugin,
        removePlugin,
        list,
        isEnabled,
        ...require('./surfaces').createSurfaceRegistry(records, isEnabled),
        ...require('./actions').actionRegistry(records, isEnabled),
        entryOf: id => {
            const record = records.get(id);
            return record && record.entry ? record.entry : null;
        },
        supportProvider: () => isEnabled('support-tickets') ? records.get('support-tickets').support : null,
        groupProviders: () => [...records.values()].filter(r => r.groups && isEnabled(r.id))
            .map(r => ({ id: r.id, ...r.groups, settings: () => state.readSettings(r.id) })),
        /** @returns {import('./context').RouteDef[]} */
        routesOf: id => {
            const record = records.get(id);
            return record ? record.routes.map(route => ({ ...route })) : [];
        },
        clients: () => [...records.values()]
            .filter(record => record.entry && isEnabled(record.id) && record.entry.manifest.client)
            .map(({ entry: { id, official, manifest } }) => ({
                id, name: manifest.name, version: manifest.version, official,
                permissions: [...manifest.permissions], hasCss: Boolean(manifest.css)
            })),
        /** @returns {Array<{ id: string, provider: Function }>} -> Profile badge providers of switched-on plugins (none in safe mode). */
        profileProviders: () => [...records.values()]
            .filter(record => record.entry && record.profileProvider && isEnabled(record.id))
            .map(record => ({ id: record.id, provider: record.profileProvider })),
        themeSources: () => [...records.values()]
            .filter(record => record.entry && isEnabled(record.id) && record.entry.manifest.permissions.includes('theme'))
            .map(record => record.id)
            .sort(),
        setEnabled,
        reportError,
        readPublicSettings,
        saveSettings,
        async resetGroupSettings(id) {
            const record = recordOf(id);
            if (!record.entry?.official || !record.groups) throw new PluginHostError(MESSAGES.noSettings);
            await setEnabled(id, false);
            await onSwitchChain(id, async () => {
                if (record.state.enabled) throw new PluginHostError('Bitte deaktiviere das Plugin zuerst.');
                await serializeWrite(id, () => state.deleteSettings(id));
            });
        },
        deleteData,
        purgeUser,
        wipeAllData
    };
}

module.exports = { createPluginHost };
