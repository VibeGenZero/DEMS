/** The MiniPage theme is data, never custom CSS. No dependency on an installed design plugin. */
const { validate } = require('./siteCommon');
const { getMedia, isMediaId } = require('./siteMedia');

const choices = {
    template: ['gaming', 'minimal', 'community', 'esports', 'roleplay', 'classic'],
    appearance: ['app', 'page'],
    scheme: ['system','light','dark'], font: ['body','display'],
    radius: ['small','normal','round'], spacing: ['compact','normal','wide']
};
const assets = ['logoId', 'faviconId', 'backgroundId'];
const colors = { background: 'Hintergrundfarbe', foreground: 'Textfarbe', accent: 'Akzentfarbe' };

function luminance(hex) {
    const [r,g,b] = hex.slice(1).match(/../g).map(pair => {
        const channel = parseInt(pair,16) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(bg, fg) {
    const [a,b] = [bg,fg].map(luminance);
    return (Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05);
}

function siteTheme(input) {
    validate(input && typeof input === 'object' && !Array.isArray(input), 'Ungültiges Seitendesign.');
    const theme = {};
    for (const [field, allowed] of Object.entries(choices)) {
        if (input[field] === undefined) continue;
        validate(allowed.includes(input[field]), 'Ungültige Darstellung. Bitte prüfe die Designauswahl.');
        theme[field] = input[field];
    }
    if (theme.template) {
        validate(input.templateVersion === 1, 'Unbekannte Vorlagenversion.');
        theme.templateVersion = 1;
    }
    if (input.colors !== undefined) {
        theme.colors = {};
        for (const [key,label] of Object.entries(colors)) {
            const value = input.colors?.[key];
            validate(typeof value === 'string' && /^#[\da-f]{6}$/i.test(value), label + ' ist ungültig.');
            if (key !== 'background') validate(contrast(input.colors.background, value) >= 4.5,
                label + ' hat zu wenig Kontrast. Bitte wähle mindestens 4,5 zu 1 zum Hintergrund.');
            theme.colors[key] = value;
        }
    }
    if (input.overrides !== undefined) {
        const fields = ['font', 'radius', 'spacing', 'colors'];
        const keys = input.overrides;
        validate(theme.template && Array.isArray(keys) && keys.length <= fields.length &&
            new Set(keys).size === keys.length && keys.every(key => fields.includes(key) && Object.hasOwn(theme, key)),
            'Ungültige Vorlagenanpassung. Bitte prüfe die Designauswahl.');
        if (keys.length) theme.overrides = [...keys];
    }
    for (const key of assets) {
        if (!input[key]) continue;
        validate(isMediaId(input[key]), 'Bitte wähle ein freigegebenes Bild.');
        theme[key] = input[key];
    }
    return theme;
}

async function checkedTheme(input) {
    const theme = siteTheme(input);
    for (const key of assets) {
        if (!theme[key]) continue;
        const item = await getMedia(theme[key]);
        validate(item?.visibility === 'public', 'Für das Design sind nur freigegebene Bilder zulässig.');
        if (key === 'logoId') theme.logoAlt = item.alt;
    }
    return theme;
}

module.exports = { siteTheme, checkedTheme };
