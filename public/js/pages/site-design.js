/** Templates produce independent drafts. Stored site choices override inherited plugin styles locally. */
import { escapeHtml } from '../core/ui.js';
import { hasThemeStyles, isStandardDesign } from '../core/pluginTheme.js';
import { siteTypes, siteAssetUrl, siteImage } from './site-blocks.js';

export const siteTemplates = {
    gaming: { name: 'Gaming', palette: ['#101421', '#f4f4ff', '#88e4da'], font: 'display', radius: 'round',
        blocks: [['hero', 'Willkommen zum Spieleabend'], ['countdown'], ['games'], ['events']] },
    minimal: { name: 'Minimal', palette: ['#ffffff', '#181925', '#3e4789'], radius: 'small',
        blocks: [['title', 'Willkommen'], ['events']] },
    community: { name: 'Community', palette: ['#f4faf7', '#1d352e', '#066544'], spacing: 'wide',
        blocks: [['title', 'Unsere Community'], ['news'], ['divider'], ['events'], ['polls']] },
    esports: { name: 'Esports', palette: ['#0b111c', '#f0f3f5', '#ffbc52'], font: 'display', radius: 'small',
        blocks: [['title', 'Wettbewerbe'], ['countdown'], ['stats'], ['events']] },
    roleplay: { name: 'Roleplay', palette: ['#2a1921', '#fff6e2', '#f1bf8a'], spacing: 'wide',
        blocks: [['hero', 'Unsere Geschichten'], ['news'], ['divider'], ['events']] },
    classic: { name: 'Classic', blocks: [] }
};

export function siteTemplateCopy(id) {
    const source = siteTemplates[id];
    const theme = { template: id, templateVersion: 1 };
    if (source.palette) {
        const [background, foreground, accent] = source.palette;
        Object.assign(theme, { colors: { background, foreground, accent }, font: source.font || 'body',
            radius: source.radius || 'normal', spacing: source.spacing || 'normal' });
    }
    const blocks = source.blocks.map(([type, text], order) => {
        const spec = siteTypes[type];
        const settings = type === 'hero' ? { title: text, text: '', buttons: [] } : type === 'title' ? { text } :
            spec.limit ? { limit: spec.limit } : {};
        return { id: id + '-' + order, type, settings, visibility: spec.members ? 'members' : 'public', order };
    });
    return { mode: id === 'classic' ? 'classic' : 'public', theme, blocks };
}

const paletteNames = { background: 'Hintergrundfarbe', foreground: 'Textfarbe', accent: 'Akzentfarbe' };
const sources = { auto: 'Automatisch', app: 'App-Design', page: 'Eigenes Seitendesign' };
const mediaLabels = { logoId: 'Logo', faviconId: 'Favicon', backgroundId: 'Hintergrundbild' };
const choices = {
    scheme: ['Farbschema', { system: 'Wie die App', light: 'Hell', dark: 'Dunkel' }],
    font: ['Schrift', { body: 'Inter', display: 'Serifenschrift' }],
    radius: ['Ecken', { normal: 'Normal', small: 'Leicht gerundet', round: 'Stark gerundet' }],
    spacing: ['Abstände', { normal: 'Normal', compact: 'Kompakt', wide: 'Groß' }]
};

function isTemplateValue(theme, defaults, key) {
    if (!defaults[key]) return false;
    if (key !== 'colors') return theme[key] === defaults[key];
    return Object.keys(paletteNames).every(name => theme.colors?.[name]?.toLowerCase() === defaults.colors[name]);
}

/** Only record an override if a deliberate choice would otherwise look like an untouched default. */
export function setSiteChoice(theme, key, value) {
    const next = { ...theme };
    if (value) next[key] = value;
    else delete next[key];
    if (!theme.template || !['colors', 'font', 'radius', 'spacing'].includes(key)) return next;
    const overrides = new Set(theme.overrides);
    if (isTemplateValue(next, siteTemplateCopy(theme.template).theme, key)) overrides.add(key);
    else overrides.delete(key);
    if (overrides.size) next.overrides = [...overrides];
    else delete next.overrides;
    return next;
}

/** Old version 1 copies stored all defaults as local settings. In automatic mode
 * inherit the untouched ones when a stylesheet is active. Keep a custom palette
 * together as one unit so the checked text/background contrast cannot be split. */
export function resolveSiteTheme(theme, active = hasThemeStyles()) {
    if (!theme) return {};
    if (theme.appearance === 'page') return theme;
    const app = theme.appearance === 'app';
    if (!app && (!active || theme.templateVersion !== 1 || !Object.hasOwn(siteTemplates, theme.template))) return theme;
    const result = { ...theme };
    const defaults = app ? {} : siteTemplateCopy(theme.template).theme;
    for (const field of [...Object.keys(choices), 'colors']) {
        if (app || (!theme.overrides?.includes(field) && isTemplateValue(theme, defaults, field))) delete result[field];
    }
    return result;
}

function options(entries, value) {
    return entries.map(([key, text]) => `<option value="${escapeHtml(key)}"${key === value ? ' selected' : ''}>
        ${escapeHtml(text)}</option>`).join('');
}

function designSelect(field, label, entries, value) {
    return `<label>${label}<select class="form-select" data-change="siteDesignChoice" data-field="${field}">
        ${options(entries, value)}</select></label>`;
}

export function sourceDescription(theme) {
    if (isStandardDesign()) return 'In diesem Tab ist das Standarddesign aktiv. Öffne DEMS ohne „?design=standard“, um deine Gestaltung zu sehen.';
    if (theme.appearance === 'app') return 'Die MiniPage folgt dem App-Design und dem veröffentlichten CSS. Deine Seitenwerte bleiben gespeichert.';
    if (theme.appearance === 'page') return 'Die gewählten Seitenwerte haben Vorrang. Freie CSS-Regeln können einzelne Elemente weiterhin gestalten.';
    return hasThemeStyles()
        ? 'Das App-Design ersetzt unveränderte Vorlagenwerte. Deine eigenen Anpassungen bleiben erhalten.'
        : 'Ohne eigenes App-Design nutzt die MiniPage die Vorlage. Ein veröffentlichtes Design ersetzt unveränderte Vorlagenwerte.';
}

export function templateComparison(id, page, designer) {
    const next = siteTemplateCopy(id);
    const describe = ({ blocks }) => blocks.map(block => siteTypes[block.type]?.name || 'Unbekannt').join(' · ') || 'Klassische Anmeldung';
    if (designer) return 'Nur das Design wird übernommen. Inhalte und Veröffentlichung bleiben erhalten.';
    if (describe(page) === describe(next)) {
        return 'Gleiche Bausteine im Entwurf und in der Vorlage. Beim Übernehmen werden deine lokalen Inhalte ersetzt. Die Live-Seite bleibt unverändert.';
    }
    return 'Aktuell (' + page.blocks.length + ') ' + describe(page) + '. Vorlage (' + next.blocks.length + ') ' + describe(next) +
        '. Die Vorlage ersetzt den lokalen Entwurf. Die Live-Seite bleibt unverändert.';
}

export function siteDesignControls(page, assets, designer, templateId) {
    const { theme } = page;
    const active = resolveSiteTheme(theme);
    const templates = Object.entries(siteTemplates).map(([id, value]) => [id, value.name]);
    const palettes = active.colors ? Object.entries(paletteNames).map(([key, label]) => {
        const value = active.colors[key];
        return `<label>${label}<span class="site-color-sample">
            <input type="color" class="form-control form-control-color" data-field="${key}"
                data-input="siteColor" value="${escapeHtml(value)}">
            <span id="site-color-${key}" aria-hidden="true">${escapeHtml(value.toUpperCase())}</span>
        </span></label>`;
    }) : [];
    const media = [['', 'Kein Bild'], ...assets.map(item => [item.id, item.alt])];
    return `<div class="site-design-top">
            <div class="site-design-choice">
                <label>Startvorlage<select class="form-select" id="site-template" data-change="siteCompare" aria-describedby="site-comparison">
                    ${options(templates, templateId)}
                </select></label>
                <button type="button" class="btn btn-secondary" data-click="siteApplyTemplate">Vorlage übernehmen</button>
                <p id="site-comparison" class="text-secondary" role="status">${escapeHtml(templateComparison(templateId, page, designer))}</p>
            </div>
            <div class="site-design-choice">
                <label>Designquelle<select class="form-select" id="site-theme-source" data-change="siteThemeSource" aria-describedby="site-source-info">
                    ${options(Object.entries(sources), theme.appearance || 'auto')}
                </select></label>
                <button type="button" class="btn btn-ghost" data-click="siteResetDesign"><i class="bi bi-arrow-counterclockwise me-1" aria-hidden="true"></i>Standarddesign</button>
                <p id="site-source-info" class="text-secondary" role="status">${escapeHtml(sourceDescription(theme))}</p>
            </div>
        </div>
        ${theme.appearance === 'app' ? '' : `<div class="site-design-values">
            <div class="site-design-grid">
                ${Object.entries(choices).map(([key, [label, fields]]) =>
                    designSelect(key, label, key === 'scheme' ? Object.entries(fields) : [['', 'Wie die App'], ...Object.entries(fields)], active[key])).join('')}
            </div>
            <div class="site-actions site-palette">
                <label class="form-check"><input class="form-check-input" type="checkbox" id="site-custom-colors"
                    data-change="siteToggleColors"${active.colors ? ' checked' : ''}> Eigene Farben</label>
                ${palettes.join('')}
            </div>
        </div>`}
        <div class="site-design-grid site-design-assets">
            ${Object.entries(mediaLabels).map(([key,label]) => designSelect(key, label, media, theme[key])).join('')}
        </div>
        <small class="text-secondary">Hier stehen nur freigegebene Bilder zur Auswahl. Das Hintergrundbild erscheint oberhalb des Textes.</small>`;
}

export function siteLogo(theme, assets = []) {
    if (!theme?.logoId || isStandardDesign()) return '';
    const alt = assets.find(item => item.id === theme.logoId)?.alt || theme.logoAlt || 'Logo der Community';
    return siteImage({ mediaId: theme.logoId, alt }, 'logo');
}

export function applySiteTheme(element, design, live = false) {
    const theme = isStandardDesign() ? {} : resolveSiteTheme(design);
    const scheme = ['light', 'dark'].includes(theme.scheme) ? theme.scheme : '';
    if (scheme) element.setAttribute('data-bs-theme', scheme);
    else element.removeAttribute?.('data-bs-theme');
    for (const [field, [, values]] of Object.entries(choices)) {
        const value = theme[field];
        if (value && Object.hasOwn(values, value)) element.dataset[field] = value;
        else delete element.dataset[field];
    }
    const picture = siteAssetUrl(theme.backgroundId);
    if (picture) {
        element.style.setProperty('--site-image', 'url("' + picture + '")');
        element.dataset.sitePicture = 'true';
    } else {
        element.style.removeProperty?.('--site-image');
        delete element.dataset.sitePicture;
    }
    for (const [key, tokens] of Object.entries({
        background: ['--bg-card', '--bg-secondary', '--bg-primary'],
        foreground: ['--text-primary', '--text-secondary', '--text-muted'],
        accent: ['--accent-text']
    })) {
        const value = theme.colors?.[key];
        for (const token of tokens) {
            if (/^#[0-9a-f]{6}$/i.test(value)) element.style.setProperty(token, value);
            else element.style.removeProperty?.(token);
        }
    }
    if (theme.colors) element.dataset.siteColors = 'true';
    else delete element.dataset.siteColors;
    if (live) {
        const icon = document.querySelector('link[rel="icon"]');
        if (icon) {
            const src = siteAssetUrl(theme.faviconId);
            icon.type = src ? 'image/webp' : 'image/svg+xml';
            icon.href = src || '/logo.svg';
        }
    }
}
