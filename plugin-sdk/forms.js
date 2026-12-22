/** Form definitions and submitted answers share the registration validator. No stored forms are accessible. */
const { FORM_FIELD_TYPE, sanitizeFormAnswers, findMissingRequiredFields } = require('../utils/formFields');
const { PluginHttpError } = require('./errors');

const types = [FORM_FIELD_TYPE.TEXT, FORM_FIELD_TYPE.TEXTAREA, FORM_FIELD_TYPE.CHECKBOX];
const reserved = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'].map(name => name.toLowerCase()));

function validate(fields, answers) {
    if (!Array.isArray(fields) || !fields.length || fields.length > 12)
        throw new PluginHttpError(400, 'Bitte lege ein bis zwölf Felder an.');
    const labels = new Set();
    const clean = fields.map(field => {
        const label = typeof field?.label === 'string' ? field.label.trim() : '';
        const key = label.normalize('NFKC').toLocaleLowerCase('de');
        if (!label || label.length > 80 || labels.has(key) || reserved.has(key))
            throw new PluginHttpError(400, 'Feldnamen müssen eindeutig und 1 bis 80 Zeichen lang sein.');
        if (!types.includes(field.type) || typeof field.required !== 'boolean')
            throw new PluginHttpError(400, 'Bitte prüfe Feldtyp und Pflichtangabe.');
        labels.add(key);
        return { label, type: field.type, required: field.required };
    });
    if (answers === undefined) return { fields: clean };
    if (!answers || typeof answers !== 'object' || Array.isArray(answers))
        throw new PluginHttpError(400, 'Antworten fehlen.');
    const supplied = sanitizeFormAnswers(clean, answers);
    const missing = findMissingRequiredFields(clean, supplied);
    if (missing.length) throw new PluginHttpError(400, 'Bitte fülle das Pflichtfeld „' + missing[0] + '“ aus.');
    return { fields: clean, answers: supplied };
}
module.exports = { validate };
