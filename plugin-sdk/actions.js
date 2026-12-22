/** Declarative rule actions. The host resolves the current record on every call. */
const { isPlainObject } = require('./manifest');
const { PluginHostError } = require('./errors');

const MEMBER_ID = /^\d{17,20}$/;
const valid = {
    member: value => typeof value === 'string' && MEMBER_ID.test(value),
    text: value => typeof value === 'string' && value.trim().length > 0 && value.length <= 500,
    number: value => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER,
    boolean: value => typeof value === 'boolean'
};
const label = value => typeof value === 'string' && value.trim() && value.length <= 80;

function schema(parameters) {
    if (!isPlainObject(parameters) || Object.keys(parameters).length > 12) throw new Error('Ungültige Parameterliste.');
    const result = {};
    for (const [name, field] of Object.entries(parameters)) {
        if (!/^[a-z][a-zA-Z0-9]{0,39}$/.test(name) || Object.hasOwn(Object.prototype, name) ||
            !isPlainObject(field) || typeof field.type !== 'string' || !Object.hasOwn(valid, field.type) || !label(field.label) ||
            (field.required !== undefined && typeof field.required !== 'boolean') ||
            Object.keys(field).some(key => !['type', 'label', 'required'].includes(key))) throw new Error('Ungültiger Aktionsparameter.');
        result[name] = { type: field.type, label: field.label, required: Boolean(field.required) };
    }
    return result;
}

function createActionsApi({ id: pluginId, requireOpen, requirePermission, register }) {
    const ids = new Set();
    return Object.freeze({
        register(definition) {
            requirePermission('actions:register');
            requireOpen();
            const { id, title, parameters = {}, run } = definition || {};
            if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(id) || ids.has(id) || ids.size >= 24 ||
                !label(title) || typeof run !== 'function') throw new Error('Ungültige oder bereits verwendete Aktion.');
            register({ key: 'plugin:' + pluginId + ':' + id, pluginId, id, title, parameters: schema(parameters), run });
            ids.add(id);
        }
    });
}

function actionRegistry(records, isEnabled) {
    const current = () => [...records.values()].filter(row => isEnabled(row.id)
        && row.entry.manifest.permissions.includes('actions:register')).flatMap(row => row.actions);
    const actions = () => current().map(({ run, ...data }) => structuredClone(data));

    function resolve(key, input) {
        const action = current().find(row => row.key === key);
        if (!action) throw new PluginHostError('Diese Plugin-Aktion ist nicht verfügbar.');
        const { parameters } = action;
        if (!isPlainObject(input) || Object.keys(input).some(name => !Object.hasOwn(parameters, name))) {
            throw new PluginHostError('Unbekannte Aktionsparameter.');
        }
        const values = {};
        for (const [name, field] of Object.entries(parameters)) {
            if (!Object.hasOwn(input, name) && !field.required) continue;
            const value = input[name];
            if (!valid[field.type](value)) throw new PluginHostError('Bitte prüfe die Aktionsparameter.');
            values[name] = value;
        }
        return { action, values };
    }

    async function runAction(key, input = {}) {
        const { action, values } = resolve(key, input);
        let timer;
        try {
            const timeout = new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error()), 5000);
            });
            const run = action.run;
            if (await Promise.race([run(values), timeout]) === false) throw new Error();
            return true;
        } catch {
            // Plugin errors can contain data that must not reach an automation log.
            throw new PluginHostError('Die Plugin-Aktion ist fehlgeschlagen.');
        } finally {
            clearTimeout(timer);
        }
    }

    return { actions, validateAction: (key, input = {}) => resolve(key, input).values, runAction };
}

module.exports = { createActionsApi, actionRegistry, MEMBER_ID };
