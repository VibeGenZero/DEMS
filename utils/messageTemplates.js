/** Shared validation and rendering for the preview and the actual Discord text. */
const common = ['event.title', 'event.url'];
const personal = [...common, 'user.id', 'user.name', 'user.mention', 'role.name', 'role.mention', 'slot.name', 'slot.emoji'];
const VARIABLES = Object.freeze({
    registration: personal, accepted: personal, rejected: personal,
    community: ['post.title', 'post.category', 'post.summary', 'post.url'],
    reminder: [...common, 'event.start'], change: [...common, 'event.changes'],
    report: ['event.title', 'report.summary', 'report.url']
});
const DEFAULTS = {
    registration: 'Deine Anfrage für **{event.title}** ist eingegangen.',
    accepted: 'Du wurdest für **{event.title}** angenommen.',
    rejected: 'Deine Anfrage für **{event.title}** wurde abgelehnt.',
    community: '**{post.title}**\n{post.summary}\n{post.url}',
    reminder: '**Erinnerung** · {event.title} beginnt am {event.start}.\n{event.url}',
    change: '**Änderung** · {event.title}\n{event.changes}\n{event.url}',
    report: '**Rückblick** · {event.title}\n{report.summary}\n{report.url}'
};

class TemplateError extends Error {}

function validateMessage(kind, text) {
    if (!Object.hasOwn(VARIABLES, kind)) throw new TemplateError('Unbekannte Nachrichtenvorlage.');
    if (typeof text !== 'string' || text.length > 2000) throw new TemplateError('Die Nachricht darf höchstens 2000 Zeichen lang sein.');
    if (/@(?:everyone|here)\b|<@(?:[&!]?)\d+>/i.test(text)) throw new TemplateError('Direkte Discord-Erwähnungen sind in dieser Vorlage nicht erlaubt.');
    const invalid = [...text.matchAll(/\{([^{}]*)\}/g)].map(match => match[1]).filter(key => !VARIABLES[kind].includes(key));
    if (invalid.length) throw new TemplateError('Unbekannte Platzhalter · ' + [...new Set(invalid)].join(', '));
    if (/[{}]/.test(text.replace(/\{[^{}]+\}/g, ''))) throw new TemplateError('Prüfe die Klammern der Platzhalter.');
}

function renderMessage(kind, template, variables) {
    validateMessage(kind, template);
    const source = template.trim() || DEFAULTS[kind];
    const message = source.replace(/\{([^{}]+)\}/g, (_match, key) => {
        const value = String(variables[key] ?? '');
        return key.endsWith('.mention') ? value : value.replace(/@(?=everyone|here|[&!]?\d)/gi, '@\u200b');
    });
    if (!message.trim() || message.length > 2000) throw new TemplateError('Die ausgefüllte Nachricht muss 1 bis 2000 Zeichen enthalten.');
    return message;
}

async function configuredMessage(kind, variables, fallback) {
    const { db, doc, getDoc } = require('../firebaseAdmin');
    const template = (await getDoc(doc(db, 'botMessages', 'templates'))).data()?.[kind] || '';
    if (!template && fallback) return fallback;
    try { return renderMessage(kind, template, variables); }
    catch (error) {
        if (error instanceof TemplateError && fallback) return fallback;
        throw error;
    }
}

module.exports = { VARIABLES, DEFAULTS, TemplateError, validateMessage, renderMessage, configuredMessage };
