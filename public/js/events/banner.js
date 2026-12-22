/** Common event artwork for overview cards, their transition and the detail page. */
import { bannerSource, isValidBannerUrl } from '../core/ui.js';

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}){1,2}$/;
export const GRADIENT_PRESETS = [
    'var(--banner-violet)',
    'var(--banner-blue)',
    'var(--banner-green)',
    'var(--banner-amber)',
    'var(--banner-rose)'
];

export function getEventGradient(eventId) {
    const idx = (eventId || '').charCodeAt(0) % GRADIENT_PRESETS.length;
    return GRADIENT_PRESETS[isNaN(idx) ? 0 : idx];
}

/**
 * Background behind the banner: shown while it loads and when it fails.
 *
 * @param {Object} event -> Event with `id` and optional `accentColor`.
 * @returns {string} -> CSS gradient in the event colour, else the gradient of its id.
 */
export function bannerBackground(event) {
    const color = typeof event.accentColor === 'string' && HEX_COLOR.test(event.accentColor) ? event.accentColor : '';
    if (!color) return getEventGradient(event.id);
    const full = color.length === 4 ? `#${[...color.slice(1)].map(digit => digit + digit).join('')}` : color;
    return `linear-gradient(135deg, ${full}99 0%, ${full} 100%)`;
}

// Only a successfully loaded image gets a decorative, blurred extension.
// Keep the original in full, including any writing or logos near its edges.
export function frameBanner(image) {
    if (!image) return;
    const extend = () => {
        if (!image.naturalWidth || !image.parentNode) return;
        const backdrop = document.createElement('img');
        backdrop.alt = '';
        backdrop.className = 'event-banner-backdrop';
        backdrop.src = image.src;
        image.before(backdrop);
    };
    if (image.complete) extend();
    else image.addEventListener('load', extend, { once: true });
}

export function renderDetailBanner(event) {
    const area = document.getElementById('detail-banner-area');
    if (!area) return;
    area.textContent = '';
    area.style.background = bannerBackground(event);
    if (!isValidBannerUrl(event.bannerUrl)) return;

    const image = document.createElement('img');
    image.className = 'event-detail-banner-img';
    image.alt = 'Eventbanner';
    image.addEventListener('error', () => image.remove(), { once: true });
    image.src = bannerSource(event.bannerUrl);
    area.appendChild(image);
    frameBanner(image);
}
