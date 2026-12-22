/** The API, its search index and CSV all use this bounded presentation shape. */
const { csvCell } = require('./csv');

const hidden = 'Ausgeblendet';
const sensitive = /(?:password|passwort|secret|token|geheim|api[_ -]?key|authorization|webhook|cookie|bearer|private[_ -]?key|check[ _-]?in[ _-]?(?:code|pin)|form(?:ular)?[\s_.-]?(?:answers?|antwort)|configuration|konfiguration|(?:^|[\s"':=(\[])(?:\/\S|[a-z]:[\\/]|\\\\)|https?:|:\/\/|[\r\n{}]|[a-z0-9+_=-]{64,}|[a-z0-9_-]{18,}\.[a-z0-9_-]{5,}\.[a-z0-9_-]{15,})/i;
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(value) && !sensitive.test(value);
const safeSummary = /^(?:CREATE_|UPDATE_EVENT|UPDATE_SERIES|UPDATE_POLL|UPDATE_REGISTRATION_STATUS|DELETE_|DUPLICATE_|ADD_REGISTRATION|MANAGE_EVENT_|START_EVENT|END_EVENT|EXTEND_SERIES|CANCEL_EVENT|NOTIFY_EVENT_CHANGE|DISCORD_CLEANUP|BULK_UPDATE_|(?:UNDO_)?CHECKIN_REGISTRATION|UPLOAD_BANNER|MESSAGE_PARTICIPANTS|ANNOUNCE_|MOVE_REGISTRATION_SLOT|AUTO_ARCHIVE_EVENT|PLUGIN_|plugin:(?:badges|event-submissions|custom-design):)/;

function safeDetails(action, details) {
    if (typeof details === 'string') {
        return safeSummary.test(action) && !sensitive.test(details) ? details.slice(0, 400) : hidden;
    }
    const result = {};
    if (!details || typeof details !== 'object') return hidden;
    for (const key of ['version', 'revision', 'sourceRevision', 'count']) {
        if (Number.isSafeInteger(details[key])) result[key] = details[key];
    }
    if (action === 'UPDATE_BOOT_TEXT' && ['dems', 'server', 'custom'].includes(details.mode)) result.mode = details.mode;
    if (Array.isArray(details.keys)) {
        result.keys = details.keys.filter(key => identifier(key) || (action === 'UPDATE_SYSTEM_SETTINGS' &&
            typeof key === 'string' && Object.hasOwn(require('./systemConfig').MANAGED_KEYS, key))).slice(0, 100);
    }
    if (action === 'UPDATE_PERMISSION_ROLES') {
        for (const key of ['added', 'created', 'changed', 'removed']) {
            if (Array.isArray(details[key])) result[key] = details[key].filter(identifier).slice(0, 100);
        }
    }
    return Object.keys(result).length ? result : hidden;
}

function safeRow(row) {
    const action = identifier(row.action) ? row.action : hidden;
    return {
        id: identifier(row.id) ? row.id : '',
        action,
        adminId: identifier(row.adminId) ? row.adminId : hidden,
        targetId: identifier(row.targetId) ? row.targetId : null,
        details: safeDetails(action, row.details),
        timestamp: Number.isFinite(Date.parse(row.timestamp)) ? new Date(row.timestamp).toISOString() : ''
    };
}

function check(condition) {
    if (!condition) throw new RangeError('Ungültiger Filter oder Zeitraum.');
}

function boundary(value, end) {
    if (!value) return end ? Infinity : -Infinity;
    check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value));
    const date = new Date(value + 'T00:00:00Z');
    check(Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value);
    return date.getTime() + (end ? 86400000 : 0);
}

function searchAudit(rows, params, exportAll = false) {
    const { q = '', actor = '', action = '' } = params;
    const page = Number(params.page ?? 1);
    const limit = Number(params.limit ?? 50);
    const from = boundary(params.from, false);
    const until = boundary(params.to, true);
    check([q, actor, action].every(value => typeof value === 'string' && value.length <= 160));
    check(Number.isSafeInteger(page) && page >= 1 && Number.isInteger(limit) && limit >= 1 && limit <= 500 && from < until);
    const needle = q.trim().toLocaleLowerCase('de');
    const data = rows.map(safeRow).filter(row => {
        if ((actor && actor !== row.adminId) || (action && action !== row.action)) return false;
        const time = Date.parse(row.timestamp);
        if ((params.from || params.to) && !(time >= from && time < until)) return false;
        return !needle || [row.action, row.adminId, row.targetId, JSON.stringify(row.details)].join(' ').toLocaleLowerCase('de').includes(needle);
    });
    data.sort((a, b) => b.timestamp.localeCompare(a.timestamp) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const total = data.length;
    return {
        data: exportAll ? data : data.slice((page - 1) * limit, page * limit),
        meta: { total, page, limit, totalPages: Math.ceil(total / limit) }
    };
}

function auditCsv(rows) {
    const columns = ['Zeitpunkt (UTC)', 'Aktion', 'Akteur', 'Ziel', 'Details'];
    return [columns, ...rows.map(row => [row.timestamp, row.action, row.adminId, row.targetId,
        typeof row.details === 'string' ? row.details : JSON.stringify(row.details)])]
        .map(row => row.map(csvCell).join(';')).join('\r\n');
}

module.exports = { searchAudit, auditCsv };
