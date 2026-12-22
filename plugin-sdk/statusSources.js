/** Outbound sources are configured on the server. No method accepts a caller-selected address. */
const { validDestination, readProviderJson } = require('./statusHttp');
const CACHE_MS = 60000;
const STREAM_URL = 'https://api.twitch.tv/helix/streams';
const credential = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,512}$/.test(value);
const identifier = value => typeof value === 'string' && /^[1-9]\d{0,24}$/.test(value);
const label = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 48 && !/[\x00-\x1f]/.test(value);
const iso = ms => new Date(ms).toISOString();

function entries(raw, max) {
    try {
        const rows = JSON.parse(raw || '[]');
        if (Array.isArray(rows) && rows.length <= max) return rows;
    } catch { /* Invalid configuration is never echoed. */ }
    return [];
}

function memo(read, now) {
    let last, due = 0, pending;
    return async () => {
        if (now() >= due) {
            pending ||= read().then(value => {
                last = value;
                due = Math.max(now() + CACHE_MS, value.retryAt || 0);
            }).finally(() => { pending = undefined; });
            await pending;
        }
        return structuredClone(last);
    };
}

function gameConfig(env) {
    if (env.DEV_MOCK === 'true') return [
        { name: 'Survival', public: true, showPlayers: true, fixture: { online: true, capacity: 24, players: 7 } },
        { name: 'Trainingsserver', fixture: { online: false } }
    ];
    const approved = new Map();
    for (const row of entries(env.GAME_STATUS_SOURCES, 6)) {
        if (!row || !label(row.name) || typeof row.url !== 'string' || row.url.length > 1024) continue;
        let url;
        try { url = new URL(row.url); } catch { continue; }
        if (!validDestination(url) || url.search || approved.has(url.href)) continue;
        approved.set(url.href, { name: row.name.trim(), public: row.public === true, showPlayers: row.showPlayers === true, url });
    }
    return [...approved.values()];
}

function occupancy(json, permitted) {
    const count = n => Number.isInteger(n) && n >= 0 && n <= 1000000;
    if (typeof json?.online !== 'boolean' || Object.keys(json).some(key => !['online', 'players', 'capacity'].includes(key)) ||
        (json.capacity !== undefined && !count(json.capacity)) ||
        (json.players !== undefined && (!count(json.players) || json.players > json.capacity))) throw new Error('Ungültiger Status.');
    return {
        state: json.online ? 'online' : 'offline',
        ...(json.capacity !== undefined ? { capacity: json.capacity } : {}),
        ...(json.online && permitted && json.players !== undefined ? { players: json.players } : {})
    };
}

/**
 * @param {object} env -> Operator configuration or explicit mock flag.
 * @param {object} options -> Optional controlled clock and transport.
 * @returns {object} -> Shared per-source reads and a public-surface flag.
 */
function gameStatusReader(env, { request = readProviderJson, now = Date.now } = {}) {
    const config = gameConfig(env);
    const readers = config.map(source => {
        let lastSuccessAt = null;
        return memo(async () => {
            const base = { name: source.name, public: source.public === true };
            try {
                const result = source.fixture ? { status: 200, json: source.fixture } : await request(source.url);
                if (result.status !== 200) throw new Error();
                const data = occupancy(result.json, source.showPlayers);
                lastSuccessAt = iso(now());
                return { ...base, ...data, checkedAt: lastSuccessAt, lastSuccessAt };
            } catch {
                return { ...base, state: 'unknown', checkedAt: iso(now()), lastSuccessAt };
            }
        }, now);
    });
    return {
        publicEnabled: config.some(source => source.public),
        async read() {
            return { servers: await Promise.all(readers.map(read => read())) };
        }
    };
}

function streamConfig(env) {
    if (env.DEV_MOCK === 'true') return [{ id: '5501', name: 'Teamplay' }, { id: '5502', name: 'Spielabend' }];
    const approved = new Map();
    for (const row of entries(env.TWITCH_CHANNELS, 30)) {
        if (row?.visible === true && identifier(row.id) && label(row.name)) {
            approved.set(row.id, { id: row.id, name: row.name.trim() });
        }
    }
    return [...approved.values()];
}

function approvedStreams(data, channels) {
    if (!Array.isArray(data)) throw new Error('Ungültige Streamdaten.');
    const live = [];
    for (const channel of channels) {
        const row = data.find(item => item?.user_id === channel.id && item.type === 'live');
        if (!row || !identifier(row.id) || !/^[a-zA-Z0-9_]{1,25}$/.test(row.user_login) ||
            typeof row.user_login !== 'string' || typeof row.title !== 'string' ||
            typeof row.started_at !== 'string' || !Number.isFinite(Date.parse(row.started_at))) continue;
        live.push({
            ...channel, session: row.id, login: row.user_login.toLowerCase(), title: row.title.trim().slice(0, 140),
            startedAt: iso(Date.parse(row.started_at))
        });
    }
    return live;
}

/**
 * Twitch Helix Get Streams. Keep only explicitly listed broadcasts, never a playback URL or thumbnail.
 * @param {object} env -> Approved channels, application ID and app access token.
 * @param {object} options -> Optional clock and provider transport.
 * @returns {object} -> One batched read shared across viewers.
 */
function streamReader(env, { request = readProviderJson, now = Date.now } = {}) {
    const channels = streamConfig(env);
    const mock = env.DEV_MOCK === 'true';
    const start = iso(now() - 1800000);
    const read = memo(async () => {
        const empty = { channels, live: [], checkedAt: iso(now()) };
        if (!channels.length) return { ...empty, state: 'unconfigured' };
        if (!mock && (!credential(env.TWITCH_CLIENT_ID) || !credential(env.TWITCH_APP_ACCESS_TOKEN))) return { ...empty, state: 'credentials' };
        try {
            const url = new URL(STREAM_URL);
            for (const channel of channels) url.searchParams.append('user_id', channel.id);
            const response = mock ? {
                status: 200, json: { data: [{ id: '991234', user_id: '5501', user_login: 'teamplay', type: 'live', title: 'Gemeinsam ins nächste Abenteuer', started_at: start }] }
            } : await request(url, {
                maxBytes: 65536, headers: { 'Client-Id': env.TWITCH_CLIENT_ID, Authorization: 'Bearer ' + env.TWITCH_APP_ACCESS_TOKEN }
            });
            if (response.status === 429) {
                const retryAt = Number(response.reset) * 1000;
                return { ...empty, state: 'quota', retryAt: Number.isFinite(retryAt) ? retryAt : now() + CACHE_MS };
            }
            if ([401, 403].includes(response.status)) return { ...empty, state: 'credentials' };
            if (response.status !== 200) throw new Error();
            return { ...empty, state: 'ok', live: approvedStreams(response.json.data, channels) };
        } catch {
            return { ...empty, state: 'error' };
        }
    }, now);
    return { read };
}

module.exports = { gameStatusReader, streamReader };
