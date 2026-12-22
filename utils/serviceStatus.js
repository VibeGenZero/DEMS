/**
 * Service status monitor: watches the services DEMS depends on (Discord login,
 * Discord API, bot, database, AI provider) so members learn why something does
 * not work right now and admins see which interface is down and since when.
 *
 * Active checks run every minute (startServiceMonitor in server.js); passive
 * results come from real requests (report(): OAuth token exchange in
 * routes/auth.js, AI chats in ai/client.js). Design:
 * docs/superpowers/specs/2026-12-14-service-status-design.md
 */

// Order of the lists in the API and the UI
const SERVICES = [
    {
        id: 'discordLogin',
        label: 'Discord-Login',
        message: 'Die Anmeldung über Discord ist gerade gestört. Falls der Login nicht klappt, versuche es in ein paar Minuten erneut.'
    },
    {
        id: 'discordApi',
        label: 'Discord-API',
        message: 'Discord antwortet gerade nicht zuverlässig. Login und Discord-Bot können deshalb eingeschränkt sein.'
    },
    {
        id: 'bot',
        label: 'Discord-Bot',
        message: 'Der Discord-Bot ist gerade nicht erreichbar: Anmelden per Discord-Button, Erinnerungen und Rollen funktionieren vorübergehend nicht. Auf der Website kannst du dich weiter anmelden.'
    },
    {
        id: 'database',
        label: 'Datenbank',
        message: 'Die Datenbank antwortet gerade nicht zuverlässig. Einige Funktionen sind vorübergehend nicht verfügbar.'
    },
    {
        id: 'ai',
        label: 'KI-Assistent',
        message: 'Der KI-Assistent ist gerade nicht verfügbar.'
    }
];

const STATE_RANK = { ok: 0, degraded: 1, down: 2 };
const STATE_WORDS = { ok: 'in Ordnung', degraded: 'eingeschränkt', down: 'gestört' };
const PASSIVE_WINDOW_MS = 10 * 60 * 1000;
const PASSIVE_DOWN_COUNT = 3;
const DEFAULT_CHECK_TIMEOUT_MS = 5000;
const SLOW_MS = 2000;
const DEFAULT_INTERVAL_MS = 60 * 1000;
// The bot needs a moment to connect after the start: "unknown" instead of "down" meanwhile
const BOT_GRACE_MS = 60 * 1000;
const DISCORD_GATEWAY_URL = 'https://discord.com/api/v10/gateway';

/**
 * The worst of some states; `off` and `unknown` do not count.
 *
 * @param {string[]} states
 * @returns {'ok'|'degraded'|'down'}
 */
function worstState(states) {
    let worst = 'ok';
    for (const state of states) {
        if (state in STATE_RANK && STATE_RANK[state] > STATE_RANK[worst]) worst = state;
    }
    return worst;
}

/** Plain code of a network error (e.g. ENOTFOUND), never free text. */
function errorCode(err) {
    let current = err;
    for (let depth = 0; current && depth < 4; depth++) {
        if (typeof current.code === 'string' && /^[A-Z][A-Z0-9_]{1,59}$/.test(current.code)) return current.code;
        current = current.cause;
    }
    return '';
}

/**
 * Ask Discord's public gateway endpoint (no token needed).
 *
 * @param {Object} [options]
 * @param {Function} [options.fetchImpl] -> fetch.
 * @param {Function} [options.clock] -> Milliseconds now (tests).
 * @param {number} [options.timeoutMs]
 * @returns {Promise<{ state: string, detail: string, latencyMs?: number }>}
 */
async function probeDiscordApi({ fetchImpl = fetch, clock = Date.now, timeoutMs = DEFAULT_CHECK_TIMEOUT_MS } = {}) {
    const started = clock();
    try {
        const res = await fetchImpl(DISCORD_GATEWAY_URL, { signal: AbortSignal.timeout(timeoutMs) });
        const latencyMs = clock() - started;
        if (res.status === 429) return { state: 'degraded', detail: 'Discord bremst Anfragen gerade aus (HTTP 429).', latencyMs };
        if (res.status >= 500) return { state: 'down', detail: `Discord antwortet mit HTTP ${res.status}.`, latencyMs };
        if (!res.ok) return { state: 'degraded', detail: `Discord antwortet mit HTTP ${res.status}.`, latencyMs };
        if (latencyMs > SLOW_MS) return { state: 'degraded', detail: `Discord antwortet langsam (${latencyMs} ms).`, latencyMs };
        return { state: 'ok', detail: `Antwort in ${latencyMs} ms`, latencyMs };
    } catch (err) {
        if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
            return { state: 'down', detail: 'Discord antwortet nicht (Zeitüberschreitung).' };
        }
        const code = errorCode(err);
        return { state: 'down', detail: code ? `Discord nicht erreichbar (${code}).` : 'Discord nicht erreichbar.' };
    }
}

/** Run a check with a time limit; a throw or a hang counts as down. */
async function runCheck(check, timeoutMs) {
    let timer;
    const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ state: 'down', detail: 'Keine Antwort (Zeitüberschreitung).' }), timeoutMs);
    });
    try {
        const result = await Promise.race([Promise.resolve().then(check), timeout]);
        if (!result || !['ok', 'degraded', 'down', 'unknown', 'off'].includes(result.state)) {
            return { state: 'unknown', detail: '' };
        }
        return result;
    } catch (err) {
        const code = errorCode(err) || (/^(SQLITE|PG)_[A-Z_]{1,48}$/.test(err?.message) ? err.message : '');
        return { state: 'down', detail: `Prüfung fehlgeschlagen: ${code || 'unbekannter Fehler'}` };
    } finally {
        clearTimeout(timer);
    }
}

/**
 * A monitor with its own checks and clock (tests build one, the app uses serviceMonitor()).
 *
 * @param {Object} options
 * @param {Object<string, Function>} options.checks -> Service id -> async () => `{ state, detail, latencyMs }`; services without a check only have passive results.
 * @param {Function} [options.now] -> () => Date.
 * @param {Function} [options.log] -> Gets one German line per state change.
 * @param {number} [options.checkTimeoutMs]
 * @returns {Object} -> `{ runChecks, report, adminSnapshot, publicSnapshot, start, stop }`.
 */
function createServiceMonitor({ checks = {}, now = () => new Date(), log = console.log, checkTimeoutMs = DEFAULT_CHECK_TIMEOUT_MS } = {}) {
    const entries = new Map(SERVICES.map(service => [service.id, {
        active: { state: checks[service.id] ? 'unknown' : 'ok', detail: '', latencyMs: null },
        checkedAt: null,
        lastSuccessAt: null,
        failures: [],
        lastFailureDetail: '',
        state: 'unknown',
        since: null
    }]));
    let lastRun = null;
    let timer = null;
    let running = null;

    // Passive failures inside the window
    function recentFailures(entry) {
        const limit = now().getTime() - PASSIVE_WINDOW_MS;
        entry.failures = entry.failures.filter(time => time > limit);
        return entry.failures.length;
    }

    // State and detail of one service right now
    function evaluate(id) {
        const entry = entries.get(id);
        const { active } = entry;
        if (active.state === 'off') return { state: 'off', detail: active.detail };
        let state = active.state;
        let detail = active.detail;
        const failures = recentFailures(entry);
        if (failures > 0) {
            const passive = failures >= PASSIVE_DOWN_COUNT ? 'down' : 'degraded';
            if (state === 'unknown' || STATE_RANK[passive] > STATE_RANK[state]) {
                state = passive;
                detail = entry.lastFailureDetail;
            }
        }
        if (id === 'discordLogin' && state !== 'unknown') {
            const api = entries.get('discordApi').active;
            if (api.state === 'down' && STATE_RANK[state] < STATE_RANK.down) {
                state = 'down';
                detail = 'Discord-API nicht erreichbar';
            }
        }
        return { state, detail };
    }

    // Keep `since` and log once per change
    function settle() {
        for (const service of SERVICES) {
            const entry = entries.get(service.id);
            const { state, detail } = evaluate(service.id);
            if (state === entry.state) continue;
            const before = entry.state;
            entry.state = state;
            entry.since = now().toISOString();
            if (state === 'down' || state === 'degraded') {
                log(`⚠️ Dienst ${service.label}: ${STATE_WORDS[state]}${detail ? ` (${detail})` : ''}`);
            } else if (state === 'ok' && (before === 'down' || before === 'degraded')) {
                log(`✅ Dienst ${service.label}: wieder in Ordnung`);
            }
        }
    }

    /** Run every active check once (parallel). */
    async function runChecks() {
        if (running) return running;
        running = (async () => {
            await Promise.all(SERVICES.filter(service => checks[service.id]).map(async (service) => {
                const result = await runCheck(checks[service.id], checkTimeoutMs);
                const entry = entries.get(service.id);
                entry.active = { state: result.state, detail: result.detail || '', latencyMs: Number.isFinite(result.latencyMs) ? result.latencyMs : null };
                entry.checkedAt = now().toISOString();
            }));
            lastRun = now().toISOString();
            settle();
            for (const [id, entry] of entries) {
                if (checks[id] && entry.state === 'ok') entry.lastSuccessAt = entry.checkedAt;
            }
        })();
        try {
            await running;
        } finally {
            running = null;
        }
    }

    /**
     * Result of a real request (passive check).
     *
     * @param {string} id -> Service id.
     * @param {{ ok: boolean, detail?: string }} result
     */
    function report(id, { ok, detail = '' } = {}) {
        const entry = entries.get(id);
        if (!entry) return;
        if (ok) {
            entry.failures = [];
            if (!checks[id]) entry.active = { state: 'ok', detail: '', latencyMs: null };
        } else {
            entry.failures.push(now().getTime());
            entry.lastFailureDetail = detail;
        }
        settle();
    }

    function snapshotEntries() {
        settle();
        return SERVICES.map(service => ({ service, entry: entries.get(service.id), ...evaluate(service.id) }));
    }

    /** Everything for admins. */
    function adminSnapshot() {
        const rows = snapshotEntries();
        return {
            overall: worstState(rows.map(row => row.state)),
            checkedAt: lastRun,
            services: rows.map(({ service, entry, state, detail }) => ({
                id: service.id,
                label: service.label,
                state,
                detail,
                since: entry.since,
                checkedAt: entry.checkedAt,
                latencyMs: entry.active.latencyMs
            }))
        };
    }

    /** What members may see: configured services, a German message only for a problem. */
    function publicSnapshot() {
        const rows = snapshotEntries().filter(row => row.state !== 'off');
        return {
            overall: worstState(rows.map(row => row.state)),
            services: rows.map(({ service, state }) => ({
                id: service.id,
                label: service.label,
                state,
                message: state === 'down' || state === 'degraded' ? service.message : ''
            }))
        };
    }

    function start(intervalMs = DEFAULT_INTERVAL_MS) {
        if (timer) return;
        runChecks().catch(() => {});
        timer = setInterval(() => runChecks().catch(() => {}), intervalMs);
        if (timer.unref) timer.unref();
    }

    function stop() {
        if (timer) clearInterval(timer);
        timer = null;
    }

    function diagnostics() {
        return snapshotEntries().map(({ service, entry, state }) => ({
            id: service.id, label: service.label, state, lastSuccessAt: entry.lastSuccessAt
        }));
    }

    return { runChecks, report, adminSnapshot, publicSnapshot, diagnostics, start, stop };
}

/**
 * The checks of the running app.
 *
 * @param {Object} options
 * @param {boolean} options.mockMode -> Dev mock mode: no network requests.
 * @param {number} [options.startedAt] -> Milliseconds of the start (grace time of the bot).
 * @returns {Object<string, Function>}
 */
function appChecks({ mockMode, startedAt = Date.now() }) {
    return {
        discordLogin: async () => {
            if (mockMode) return { state: 'ok', detail: 'Mock-Modus: Persona-Login' };
            if (!process.env.DISCORD_CLIENT_ID || !process.env.DISCORD_CLIENT_SECRET) {
                return { state: 'off', detail: 'Discord-Anwendung nicht eingerichtet' };
            }
            return { state: 'ok', detail: 'Keine Fehler bei den letzten Anmeldungen' };
        },
        discordApi: async () => (mockMode ? { state: 'ok', detail: 'Mock-Modus: nicht geprüft' } : probeDiscordApi()),
        bot: async () => {
            if (!mockMode && !process.env.DISCORD_BOT_TOKEN) return { state: 'off', detail: 'Kein Bot-Token eingerichtet' };
            // Required here: bot.js loads modules that load this file
            const status = require('../bot').getBotStatus() || {};
            if (status.online) {
                return { state: 'ok', detail: status.guildName ? `Online auf ${status.guildName}` : 'Online', latencyMs: status.ping || null };
            }
            if (Date.now() - startedAt < BOT_GRACE_MS) return { state: 'unknown', detail: 'Bot verbindet sich …' };
            return { state: 'down', detail: 'Bot ist nicht mit Discord verbunden' };
        },
        database: async () => {
            const { db, doc, getDoc } = require('../firebaseAdmin');
            const { selectStoreKind } = require('../db/config');
            const kind = selectStoreKind(process.env) === 'postgres' ? 'PostgreSQL' : 'SQLite';
            const started = Date.now();
            await getDoc(doc(db, 'maintenanceSettings', 'config'));
            const latencyMs = Date.now() - started;
            if (latencyMs > SLOW_MS) return { state: 'degraded', detail: `${kind} antwortet langsam (${latencyMs} ms)`, latencyMs };
            return { state: 'ok', detail: kind, latencyMs };
        },
        ai: async () => {
            const { PROVIDERS, isAiConfigured } = require('../ai/client');
            if (!isAiConfigured()) return { state: 'off', detail: 'Keine KI eingerichtet' };
            const provider = (PROVIDERS[process.env.AI_PROVIDER] || {}).label || 'Mock';
            return { state: 'ok', detail: provider };
        }
    };
}

let appMonitor = null;

/** The monitor of the running app (created on first use). */
function serviceMonitor() {
    if (!appMonitor) {
        const { IS_MOCK_MODE } = require('../dev/mockMode');
        const checks = appChecks({ mockMode: IS_MOCK_MODE });
        // Mock mode: the dev panel can simulate outages (dev/simulation.js)
        appMonitor = createServiceMonitor({ checks: IS_MOCK_MODE ? require('../dev/simulation').wrapChecks(checks) : checks });
    }
    return appMonitor;
}

/** Start the checks of the app (server.js, after the bot). */
function startServiceMonitor(intervalMs = DEFAULT_INTERVAL_MS) {
    serviceMonitor().start(intervalMs);
}

/**
 * Passive result for the app monitor; never throws (callers are login and AI paths).
 *
 * @param {string} id -> Service id.
 * @param {{ ok: boolean, detail?: string }} result
 */
function reportServiceResult(id, result) {
    try {
        serviceMonitor().report(id, result);
    } catch (err) {
        console.error('Dienststatus konnte nicht gemeldet werden:', err.message);
    }
}

module.exports = {
    SERVICES,
    worstState,
    probeDiscordApi,
    createServiceMonitor,
    appChecks,
    serviceMonitor,
    startServiceMonitor,
    reportServiceResult
};
