/** Version 1 has a closed vocabulary. No expression syntax or executable payloads. */
class RuleError extends Error {
    constructor(message, field, status = 400) {
        super(message);
        this.field = field;
        this.status = status;
    }
}

function ensure(ok, field, message = 'Bitte prüfe dieses Feld.') {
    if (!ok) throw new RuleError(message, field);
}

function fields(data, keys, field = 'rule') {
    ensure(data && typeof data === 'object' && !Array.isArray(data) &&
        Object.keys(data).every(key => keys.includes(key)), field, 'Unbekannte oder ungültige Eingabe.');
}

const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const integer = (value, min, max = 100000) => Number.isInteger(value) && value >= min && value <= max;
const plain = (value, size) => typeof value === 'string' && value.trim() && value.length <= size;
const operators = { lt: (a, b) => a < b, eq: (a, b) => a === b, gte: (a, b) => a >= b };

function checkedTrigger(trigger) {
    const kind = trigger?.kind;
    ensure(['remaining', 'accepted', 'completed', 'ended'].includes(kind), 'trigger', 'Wähle einen Auslöser.');
    fields(trigger, kind === 'ended' ? ['kind'] : ['kind', kind === 'remaining' ? 'hours' : 'count'], 'trigger');
    if (kind === 'remaining') ensure(integer(trigger.hours, 1, 720), 'trigger.hours', 'Wähle 1 bis 720 Stunden.');
    if (kind === 'accepted' || kind === 'completed') ensure(integer(trigger.count, 1), 'trigger.count', 'Gib eine positive Anzahl ein.');
    return { ...trigger };
}

function checkedCondition(row, index) {
    const key = 'conditions.' + index;
    fields(row, ['field', 'op', 'value'], key);
    const numeric = ['accepted', 'completed', 'remainingHours'].includes(row.field);
    const valid = numeric ? integer(row.value, 0) : row.field === 'ended' && row.op === 'eq' && typeof row.value === 'boolean';
    ensure(valid && typeof row.op === 'string' && Object.hasOwn(operators, row.op), key, 'Prüfe den Vergleich und den Wert.');
    return { ...row };
}

function checkedAction(action, trigger, index) {
    const key = 'actions.' + index;
    if (action?.kind === 'message') {
        fields(action, ['kind', 'channelId', 'text'], key);
        ensure(id(action.channelId), key + '.channelId', 'Wähle einen Textkanal.');
        ensure(plain(action.text, 800) && !/(?:https?:|www\.|discord\.gg\/|[a-z]+:\/\/|@everyone|@here|<@)/i.test(action.text),
            key + '.text', 'Gib bis zu 800 Zeichen ohne Links oder Erwähnungen ein.');
    } else if (action?.kind === 'role') {
        fields(action, ['kind', 'roleId'], key);
        ensure(trigger.kind === 'completed' && id(action.roleId), key + '.roleId', 'Wähle eine erlaubte Rolle für abgeschlossene Teilnahmen.');
    } else if (['feedback', 'recap'].includes(action?.kind)) {
        fields(action, ['kind'], key);
        ensure(trigger.kind === 'ended', key, 'Diese Aktion setzt den Auslöser Eventende voraus.');
    } else if (action?.kind === 'plugin') {
        fields(action, ['kind', 'key', 'parameters'], key);
        ensure(typeof action.key === 'string' && /^plugin:[a-z0-9-]+:[a-z0-9-]+$/.test(action.key) &&
            action.parameters && typeof action.parameters === 'object' && !Array.isArray(action.parameters), key, 'Prüfe die Plugin-Aktion.');
    } else throw new RuleError('Unbekannte Aktion.', key);
    return { ...action };
}

function checkedRule(input) {
    fields(input, ['schemaVersion', 'title', 'eventId', 'trigger', 'conditions', 'actions']);
    ensure(input.schemaVersion === 1, 'rule', 'Unbekannte Regelversion.');
    ensure(plain(input.title, 100), 'title', 'Gib einen Namen mit höchstens 100 Zeichen ein.');
    ensure(input.eventId === '' || id(input.eventId), 'eventId', 'Wähle einen Termin.');
    const trigger = checkedTrigger(input.trigger);
    ensure(Array.isArray(input.conditions) && input.conditions.length <= 8, 'conditions', 'Wähle höchstens acht Bedingungen.');
    ensure(Array.isArray(input.actions) && input.actions.length > 0 && input.actions.length <= 8, 'actions', 'Wähle eine bis acht Aktionen.');
    const conditions = input.conditions.map(checkedCondition);
    ensure(!conditions.some(row => row.field === 'completed') || trigger.kind === 'completed',
        'conditions', 'Abgeschlossene Teilnahmen lassen sich nur beim gleichnamigen Auslöser vergleichen.');
    return { schemaVersion: 1, title: input.title.trim(), eventId: input.eventId, trigger, conditions,
        actions: input.actions.map((action, index) => checkedAction(action, trigger, index)) };
}

function allowedAction(action, index, catalog, host) {
    const key = 'actions.' + index;
    if (action.kind === 'role') ensure(catalog.roles.some(role => role.id === action.roleId), key + '.roleId',
        'Diese Rolle darf der Bot nicht vergeben.');
    if (action.kind === 'message') ensure(catalog.channels.some(row => row.id === action.channelId), key + '.channelId',
        'Dieser Kanal ist nicht verfügbar.');
    if (action.kind === 'feedback') ensure(catalog.feedback, key, 'Das Feedback-Plugin ist nicht verfügbar.');
    if (action.kind === 'plugin') {
        try {
            return { ...action, parameters: host.validateAction(action.key, action.parameters) };
        } catch { throw new RuleError('Plugin-Aktion nicht verfügbar oder Parameter ungültig.', key); }
    }
    return action;
}

function checkActions(rule, catalog, host) {
    const checked = checkedRule(rule);
    checked.actions = checked.actions.map((row, i) => allowedAction(row, i, catalog, host));
    return checked;
}

function triggered(trigger, facts) {
    switch (trigger.kind) {
    case 'remaining': return !facts.ended && facts.remainingHours > trigger.hours - 1 && facts.remainingHours <= trigger.hours;
    case 'accepted': return !facts.ended && facts.remainingHours > 0 && facts.accepted >= trigger.count;
    case 'ended': return facts.ended;
    case 'completed': return facts.ended && facts.completed === trigger.count;
    default: return false;
    }
}

function checks(rule, facts) {
    const trigger = triggered(rule.trigger, facts);
    const conditions = rule.conditions.map(row => operators[row.op](facts[row.field], row.value));
    return { trigger, conditions, matches: trigger && conditions.every(Boolean) };
}

function sampleRule(input, example, catalog, host) {
    const rule = checkedRule(input);
    fields(example, ['remainingHours', 'accepted', 'completed', 'ended'], 'example');
    ensure(['remainingHours', 'accepted', 'completed'].every(key => integer(example[key], 0)) &&
        typeof example.ended === 'boolean', 'example', 'Prüfe die Beispieldaten.');
    const plan = checks(rule, example);
    const steps = rule.actions.map((row, i) => {
        try {
            allowedAction(row, i, catalog, host);
            return { kind: row.kind, state: plan.matches ? 'matched' : 'skipped' };
        } catch (error) {
            return { kind: row.kind, state: 'failed', message: error.message, field: error.field };
        }
    });
    return { ...plan, steps };
}

function ruleTemplates({ roles, channels }) {
    const base = { schemaVersion: 1, eventId: '', conditions: [] };
    const ended = { remainingHours: 0, accepted: 5, completed: 10, ended: true };
    return [
        { rule: { ...base, title: 'Erinnerung bei Unterbesetzung', trigger: { kind: 'remaining', hours: 24 },
            conditions: [{ field: 'accepted', op: 'lt', value: 5 }],
            actions: [{ kind: 'message', channelId: channels[0]?.id || '', text: 'Wir suchen noch Mitspieler für morgen.' }] },
            example: { remainingHours: 24, accepted: 4, completed: 0, ended: false } },
        { rule: { ...base, title: 'Auszeichnung nach zehn Teilnahmen', trigger: { kind: 'completed', count: 10 },
            actions: [{ kind: 'role', roleId: roles[0]?.id || '' }] }, example: ended },
        { rule: { ...base, title: 'Feedback und Rückblick nach Ende', trigger: { kind: 'ended' },
            actions: [{ kind: 'feedback' }, { kind: 'recap' }] }, example: ended }
    ];
}

module.exports = { RuleError, ensure, fields, checkedRule, checkActions, allowedAction, sampleRule, ruleTemplates, checks, triggered };
