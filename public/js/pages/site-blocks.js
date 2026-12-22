/** The editor and the visitor use the same set of supported block types. */
import { escapeHtml, renderMarkdownSafe } from '../core/ui.js';

const labelUrl = [['label', 'Beschriftung', 80], ['url', 'Link (HTTPS)', 2048]];
const linkFields = { fields: labelUrl, group: 'Link', max: 12 };
const imageInput = ['mediaId', 'Bild'];
export const siteTypes = {
    title: { name: 'Titel', icon: 'type-h2', main: [['text', 'Titel', 200, 3]] },
    text: { name: 'Text', icon: 'text-left', main: [['text', 'Text', 5000, 8]] },
    image: { name: 'Bild', icon: 'image', main: [imageInput] },
    hero: { name: 'Titelbild mit Buttons', icon: 'card-heading', main: [
        ['title', 'Titel', 200], ['text', 'Kurztext', 1000, 3], imageInput
    ], fields: labelUrl, group: 'Button', max: 3 },
    markdown: { name: 'Markdown', icon: 'markdown', main: [['text', 'Formatierter Text (Markdown)', 10000, 8]] },
    rules: { name: 'Regeln', icon: 'list-ol', fields: [['text', 'Regel', 800, 3]], group: 'Regel', max: 20 },
    faq: { name: 'FAQ', icon: 'question-circle', fields: [['question', 'Frage', 200], ['answer', 'Antwort', 2000, 4]],
        group: 'Frage', max: 20 },
    divider: { name: 'Trennlinie', icon: 'hr' },
    team: { name: 'Team', icon: 'people', fields: [['name', 'Öffentlicher Name', 80], ['role', 'Aufgabe', 100], imageInput],
        group: 'Person', max: 20 },
    gallery: { name: 'Galerie', icon: 'images', fields: [imageInput], group: 'Bild', max: 12 },
    events: { name: 'Freigegebene Termine', icon: 'calendar-event', live: true, limit: 4 },
    countdown: { name: 'Countdown', icon: 'stopwatch', live: true },
    stats: { name: 'Terminzahlen', icon: 'bar-chart', live: true },
    polls: { name: 'Abstimmungen', icon: 'card-checklist', live: true, members: true, limit: 4 },
    games: { name: 'Offene Spielrunden', icon: 'controller', live: true, members: true, limit: 4 },
    news: { name: 'Community-Beiträge', icon: 'newspaper', live: true, limit: 3 },
    plugin: { name: 'Plugin-Baustein', icon: 'puzzle', live: true },
    links: { name: 'Links', icon: 'link-45deg', ...linkFields },
    partners: { name: 'Partner', icon: 'building', ...linkFields },
    social: { name: 'Soziale Netzwerke', icon: 'share', ...linkFields },
    header: { name: 'Kopfnavigation', icon: 'menu-button-wide', ...linkFields },
    footer: { name: 'Fußnavigation', icon: 'layout-text-window', ...linkFields },
    discord: { name: 'Discord-Einladung', icon: 'discord', main: [['url', 'Discord-Einladung (HTTPS)', 2048, 3]] },
    imprint: { name: 'Impressum', icon: 'box-arrow-up-right', main: [['url', 'Impressum (HTTPS)', 2048, 3]] }
};

export function siteAssetUrl(id) {
    return typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) ?
        '/api/site/media/' + id : '';
}

export function siteImage(item, variant = item?.kind) {
    const src = siteAssetUrl(item?.mediaId);
    if (!src) return '';
    const kind = ['logo', 'banner', 'favicon', 'gallery'].includes(variant) ? variant : 'gallery';
    return `<img class="site-image site-image-${kind}" src="${src}" alt="${escapeHtml(item.alt)}" loading="lazy">`;
}

function outbound(item, button = false) {
    let url;
    try { url = new URL(item.url); } catch { return ''; }
    if (url.protocol !== 'https:' || url.username || url.password || !item.label) return '';
    return `<a class="${button ? 'btn btn-accent' : 'site-external'}" href="${escapeHtml(url.href)}"
        target="_blank" rel="noopener noreferrer">${escapeHtml(item.label)}</a>`;
}

export function richSiteContent(type, settings) {
    const rows = Array.isArray(settings.items) ? settings.items : [];
    switch (type) {
        case 'hero':
            return `<div class="site-hero site-stack">${siteImage(settings, 'banner')}
                <h2 class="minipage-title">${escapeHtml(settings.title)}</h2>
                <div class="minipage-text">${escapeHtml(settings.text)}</div>
                <div class="site-actions">${(settings.buttons || []).map(item => outbound(item, true)).join('')}</div></div>`;
        case 'markdown':
            return `<div class="site-markdown">${renderMarkdownSafe(settings.text, { article: true })}</div>`;
        case 'rules':
            return `<ol class="site-rules">${rows.map(item => `<li>${escapeHtml(item.text)}</li>`).join('')}</ol>`;
        case 'faq':
            return `<div class="site-faq">${rows.map(item => `<details><summary>${escapeHtml(item.question)}</summary>
                <p class="minipage-text">${escapeHtml(item.answer)}</p></details>`).join('')}</div>`;
        case 'divider': return '<hr>';
        case 'team':
            return `<div class="site-people">${rows.map(item => `<div>
                ${siteImage(item, 'logo')}<strong>${escapeHtml(item.name)}</strong>
                <span>${escapeHtml(item.role)}</span></div>`).join('')}</div>`;
        case 'gallery':
            return `<div class="site-gallery">${rows.map(item => siteImage(item, 'gallery')).join('')}</div>`;
        case 'links': case 'partners': case 'social': case 'header': case 'footer':
            return `<nav class="site-actions site-links" aria-label="${siteTypes[type].name}">
                ${rows.map(item => outbound(item)).join('')}</nav>`;
        default: return '';
    }
}

export function siteLayout(content, block) {
    if (!content) return '';
    const classes = [];
    if (['left', 'center', 'right'].includes(block.align)) classes.push('site-align-' + block.align);
    if (['compact', 'normal', 'wide'].includes(block.spacing)) classes.push('site-spacing-' + block.spacing);
    return classes.length ? `<div class="${classes.join(' ')}">${content}</div>` : content;
}
