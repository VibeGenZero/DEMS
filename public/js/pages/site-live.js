/** The API projects each audience separately. No private records reach the guest page. */
import { BANNER_PATH, escapeHtml } from '../core/ui.js';
import { registerActions } from '../core/actions.js';
import { rememberPendingRoute } from '../core/router.js';
import { startCountdown, stopCountdown } from '../events/countdown.js';
import { siteTypes, siteImage } from './site-blocks.js';

function eventLink(item, guest) {
    if (!/^#event\/[\w-]+$/.test(item.target)) return '';
    const when = new Date(item.startDate);
    if (!Number.isFinite(when.getTime())) return '';
    const date = when.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
    const target = escapeHtml(item.target);
    const picture = item.image ? siteImage({ mediaId: item.image.id, alt: item.image.alt }, 'banner') :
        BANNER_PATH.test(item.bannerUrl) ? `<img class="site-image site-image-banner" alt="" src="${escapeHtml(item.bannerUrl)}">` : '';
    return `<article class="site-event">
        ${picture}
        <div class="site-stack"><time class="text-secondary" datetime="${when.toISOString()}">${date} Uhr</time>
        <strong>${escapeHtml(item.title)}</strong>
        ${item.text ? `<p class="mb-0">${escapeHtml(item.text)}</p>` : ''}
        ${guest ? `<a class="btn btn-sm btn-discord" href="/auth/discord" data-click="siteLogin" data-target="${target}">
            <i class="bi bi-discord me-1" aria-hidden="true"></i>Mit Discord zum Event</a>` :
            `<a href="${target}">Zum Event</a>`}</div></article>`;
}

function otherLink(item) {
    if (!/^#(?:poll\/[\w-]+|p\/spielesuche)$/.test(item.target)) return '';
    return `<a href="${escapeHtml(item.target)}">${escapeHtml(item.title)}</a>`;
}

function newsCard(item, guest) {
    const picture = item.image ? siteImage({ mediaId: item.image.id, alt: item.image.alt }, 'banner') : '';
    const more = !guest && /^[\w-]+$/.test(item.id) ?
        `<a href="#community/${escapeHtml(item.id)}">Beitrag lesen</a>` : '';
    return `<article class="site-event">${picture}<div class="site-stack">
        <span class="text-secondary">${escapeHtml(item.category)}</span>
        <strong>${escapeHtml(item.title)}</strong><p class="mb-0">${escapeHtml(item.summary)}</p>
        ${more}</div></article>`;
}

export function liveSiteContent(block, { guest, sources, previousCountdown }) {
    const { type } = block;
    const spec = siteTypes[type];
    if (guest && spec.members) return '';
    const data = sources ? sources[type] : block.settings;
    if (type === 'plugin') {
        const selected = sources ? data?.items?.find(item => item.pluginId === block.settings.pluginId &&
            item.blockId === block.settings.blockId) : data?.items?.[0];
        if (!selected?.text) return '';
        const lines = (selected.items || []).map(line => `<li>${escapeHtml(line)}</li>`).join('');
        return `<section class="site-stack site-live"><h3>${escapeHtml(selected.title)}</h3>
            <p class="mb-0">${escapeHtml(selected.text)}</p>${lines ? '<ul>' + lines + '</ul>' : ''}</section>`;
    }
    const items = (data?.items || []).slice(0, block.settings.limit ?? 10);
    let html = '';
    let heading = spec.name;
    if (type === 'stats' && (data?.upcoming || data?.running)) {
        html = `<div class="site-actions">
            <span><strong>${Number(data.upcoming)}</strong> demnächst</span>
            <span><strong>${Number(data.running)}</strong> laufen gerade</span></div>`;
    } else if (type === 'countdown' && items.length) {
        const first = items[0];
        html = `<div class="countdown countdown-live" role="timer" aria-label="Zeit bis zum Event"
            data-site-countdown="${escapeHtml(first.startDate)}"></div>${eventLink(first, guest)}`;
    } else if (type === 'events') {
        const dates = previousCountdown ? items.filter(item => item.target !== previousCountdown) : items;
        if (dates.length < items.length) heading = 'Weitere Termine';
        html = dates.map(item => eventLink(item, guest)).join('');
    } else if (type === 'news') html = items.map(item => newsCard(item, guest)).join('');
    else html = items.map(otherLink).join('');
    if (!html) return '';
    return `<section class="site-stack site-live"><h3>${heading}</h3>${html}</section>`;
}

export function siteTimers(panel, start) {
    for (const element of panel.querySelectorAll('[data-site-countdown]')) {
        if (start) startCountdown(element, element.dataset.siteCountdown);
        else stopCountdown(element);
    }
}

registerActions({
    siteLogin: link => {
        if (!/^#event\/[\w-]+$/.test(link.dataset.target)) return;
        rememberPendingRoute(link.dataset.target.slice(1));
        window.location.href = '/auth/discord';
    }
});
