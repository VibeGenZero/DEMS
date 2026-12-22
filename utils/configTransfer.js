/** Portable, non-secret configuration only. A preview never writes anything. */
const { createHash } = require('node:crypto');
const config = require('./systemConfig');
const { normalizeSystemValue } = require('./systemValues');

const KEYS = ['SERVER_NAME', 'TIMEZONE', 'DISCORD_THREAD_SYNC', 'DISCORD_ANNOUNCE_CHANNEL_ID', 'DISCORD_EVENT_CATEGORY_ID'];
const FORMAT = 'dems.settings';
const isRecord = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));

function exportConfig(options = {}) {
    const settings = config.listSystemSettings(options);
    const values = {};
    for (const key of KEYS) {
        const setting = settings.find(item => item.key === key);
        if (!setting || setting.secret) throw new Error('Invalid portable setting');
        values[key] = normalizeSystemValue(key, setting.value).value ?? '';
    }
    return { format: FORMAT, version: 1, values };
}

async function validTarget(key, id, options) {
    if (!id) return true;
    const guild = options.env?.DISCORD_GUILD_ID || process.env.DISCORD_GUILD_ID;
    if (key === 'DISCORD_ANNOUNCE_CHANNEL_ID') {
        return (await (options.discord || require('../bot')).getGuildChannels(guild))
            .some(row => row.id === id && row.type === 'text');
    }
    if (key === 'DISCORD_EVENT_CATEGORY_ID') {
        return (await (options.discord || require('../bot')).getGuildCategories(guild)).some(row => row.id === id);
    }
    return true;
}

async function planConfigImport(file, options = {}) {
    const revision = config.configurationRevision();
    const changes = [];
    const locked = [];
    const errors = [];
    const plan = { errors, changes, locked, ticket: null };
    if (!isRecord(file) || file.format !== FORMAT || file.version !== 1 || !isRecord(file.values) ||
        Object.keys(file).some(key => !['format', 'version', 'values'].includes(key))) {
        errors.push({ key: '', message: 'Dateiformat oder Version wird nicht unterstützt.' });
        return plan;
    }
    const current = exportConfig(options).values;
    if (Object.keys(file.values).some(key => !KEYS.includes(key))) {
        errors.push({ key: '', message: 'Die Datei enthält nicht freigegebene Schlüssel.' });
    }
    for (const key of KEYS) {
        if (!Object.hasOwn(file.values, key)) continue;
        const raw = file.values[key];
        const blocked = config.isLocked(key);
        if (blocked) locked.push(key);
        if (typeof raw !== 'string' || raw.length > 200 ||
            (key === 'SERVER_NAME' && raw.trim().length > 100) ||
            (key === 'DISCORD_THREAD_SYNC' && !['true', 'false', ''].includes(raw))) {
            errors.push({ key, message: 'Ungültiger Wert oder zu langer Text.' });
            continue;
        }
        const { value, error } = normalizeSystemValue(key, raw);
        if (error) errors.push({ key, message: error });
        else if (blocked && value !== current[key]) errors.push({ key, message: 'Durch die Umgebung gesperrt.' });
        else if (!await validTarget(key, value, options)) {
            errors.push({ key, message: 'Kanal oder Kategorie ist auf diesem Discord-Server nicht verfügbar.' });
        } else if (value !== current[key]) {
            changes.push({ key, before: current[key], after: value, restart: config.MANAGED_KEYS[key].applies === 'restart' });
        }
    }
    if (!errors.length && changes.length) {
        // The per-process revision rotates only after a successful settings write.
        plan.ticket = createHash('sha256').update(JSON.stringify([revision, changes, options.by])).digest('hex');
    }
    return plan;
}

function rejected(status) {
    const message = status === 409
        ? 'Die Vorschau ist nicht mehr aktuell. Prüfe die Datei erneut.'
        : 'Diese Datei kann nicht übernommen werden. Prüfe die angegebenen Felder.';
    return Object.assign(new Error(message), { status });
}

async function applyConfigImport(file, ticket, options = {}) {
    const expectedRevision = config.configurationRevision();
    const plan = await planConfigImport(file, options);
    if (plan.errors.length) throw rejected(400);
    if (!plan.ticket || plan.ticket !== ticket) throw rejected(409);
    const values = Object.fromEntries(plan.changes.map(row => [row.key, row.after]));
    try {
        return await config.saveSystemValues(values, { ...options, expectedRevision });
    } catch (error) {
        if (error.code === 'stale_revision') throw rejected(409);
        throw error;
    }
}

module.exports = { exportConfig, planConfigImport, applyConfigImport };
