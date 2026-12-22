/** The same field whitelist is applied to draft writes and to stored pages before rendering. */
const { SitePageError, validate } = require('./siteCommon');
const { isMediaId } = require('./siteMedia');
const { liveTypes } = require('./siteLive');

const links = ['links', 'partners', 'social', 'header', 'footer'];

function text(value, limit, required = false) {
    validate(typeof value === 'string' && value.length <= limit && (!required || value.trim()),
        'Bitte prüfe die Textfelder des Bausteins (höchstens ' + limit + ' Zeichen).');
    return value;
}

function image(row, optional = false) {
    if (!row?.mediaId && optional) return {};
    validate(isMediaId(row?.mediaId), 'Bitte wähle ein Bild aus der Medienbibliothek.');
    const item = { mediaId: row.mediaId };
    if (typeof row.alt === 'string') item.alt = row.alt.slice(0, 300);
    if (['gallery', 'logo', 'banner', 'favicon'].includes(row.kind)) item.kind = row.kind;
    return item;
}

function destination(value) {
    const message = 'Links müssen mit https:// beginnen und dürfen keine Zugangsdaten enthalten.';
    validate(typeof value === 'string' && value.length <= 2048 && /^https:\/\/[^\s\\]+$/i.test(value), message);
    let url;
    try { url = new URL(value); } catch { validate(false, message); }
    validate(!url.username && !url.password && url.href.length <= 2048, message);
    return url.href;
}

function action(row) {
    return { label: text(row.label, 80, true), url: destination(row.url) };
}

function rows(items, pick, max = 20, min = 1) {
    validate(Array.isArray(items) && items.length >= min && items.length <= max,
        'Dieser Baustein benötigt ' + min + ' bis ' + max + ' Einträge.');
    return items.map(row => {
        validate(row && typeof row === 'object' && !Array.isArray(row), 'Ungültiger Eintrag im Baustein.');
        return pick(row);
    });
}

function blockLayout(block) {
    const result = {};
    if (block.align != null) {
        validate(['left', 'center', 'right'].includes(block.align), 'Bitte wähle eine gültige Ausrichtung.');
        result.align = block.align;
    }
    if (block.spacing != null) {
        validate(['compact', 'normal', 'wide'].includes(block.spacing), 'Bitte wähle einen gültigen Abstand.');
        result.spacing = block.spacing;
    }
    return result;
}

function blockSettings(type, input) {
    validate(input && typeof input === 'object' && !Array.isArray(input), 'Die Baustein-Einstellungen fehlen.');
    if (links.includes(type)) return { items: rows(input.items, action, 12) };
    if (type === 'plugin') {
        const { pluginId, blockId } = input;
        validate(typeof pluginId === 'string' && require('../plugin-sdk/manifest').ID_PATTERN.test(pluginId) &&
            typeof blockId === 'string' && require('../plugin-sdk/surfaces').SURFACE_ID.test(blockId) &&
            Object.keys(input).every(key => ['pluginId', 'blockId'].includes(key)), 'Bitte wähle einen gültigen Plugin-Baustein.');
        return { pluginId, blockId };
    }
    if (liveTypes.includes(type)) {
        if (type === 'countdown' || type === 'stats') return {};
        const limit = input.limit ?? 4;
        validate(Number.isInteger(limit) && limit >= 1 && limit <= 10, 'Bitte wähle zwischen 1 und 10 Einträgen.');
        return { limit };
    }
    switch (type) {
        case 'title': return { text: text(input.text, 200) };
        case 'text': return { text: text(input.text, 5000) };
        case 'markdown': return { text: text(input.text, 10000, true) };
        case 'image': return image(input);
        case 'hero': return { title: text(input.title, 200, true), text: text(input.text ?? '', 1000),
            ...image(input, true), buttons: rows(input.buttons ?? [], action, 3, 0) };
        case 'divider': return {};
        case 'rules': return { items: rows(input.items, row => ({ text: text(row.text, 800, true) })) };
        case 'faq': return { items: rows(input.items, row => ({
            question: text(row.question, 200, true), answer: text(row.answer, 2000, true)
        })) };
        case 'gallery': return { items: rows(input.items, row => image(row), 12) };
        case 'team': return { items: rows(input.items, row => ({
            name: text(row.name, 80, true), role: text(row.role ?? '', 100), ...image(row, true)
        })) };
        case 'imprint': return { url: destination(input.url) };
        case 'discord': {
            const url = destination(input.url);
            validate(/^https:\/\/(?:discord\.gg\/|discord\.com\/invite\/)[\w-]+\/?$/.test(url),
                'Bitte einen gültigen Discord-Einladungslink angeben.');
            return { url };
        }
        default: throw new SitePageError(400, 'Unbekannter Bausteintyp.');
    }
}

function siteBlock(block) {
    return { type: block.type, settings: blockSettings(block.type, block.settings), ...blockLayout(block) };
}

module.exports = { siteBlock };
