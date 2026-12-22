/** A published welcome page is optional. The existing login and events stay usable without it. */
import { richSiteContent, siteImage, siteLayout, siteTypes } from './site-blocks.js';
import { liveSiteContent, siteTimers } from './site-live.js';
import { applySiteTheme, siteLogo } from './site-design.js';
import { state } from '../core/state.js';
import { onThemeLoad } from '../core/pluginTheme.js';
import { escapeHtml, toggleElement } from '../core/ui.js';

let generation = 0;
let changes;
let stopWatchingTheme;
let sessionCleanup;
const SESSION_ENDED = 'dems_session_ended';

export function onMiniPageSessionEnd(cleanup) {
    sessionCleanup = cleanup;
}

export function clearMiniPageSession() {
    clearMiniPage();
    sessionCleanup?.();
}

/** Clear the local copy first, including when cross-tab storage is blocked. */
export function endMiniPageSession() {
    clearMiniPageSession();
    try {
        localStorage.setItem(SESSION_ENDED, String(Date.now()));
    } catch { /* Storage is optional. */ }
}

export function watchMiniPageSession() {
    window.addEventListener('storage', event => {
        if (event.key === SESSION_ENDED && state.currentUser) clearMiniPageSession();
    });
}

function renderLink(type, value) {
    if (typeof value !== 'string') return '';
    let url;
    try {
        url = new URL(value);
    } catch {
        return '';
    }
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    const invite = type === 'discord';
    if (invite && !/^https:\/\/(?:discord\.gg\/|discord\.com\/invite\/)[\w-]+\/?$/.test(url.href)) return '';
    const label = invite ? 'Discord beitreten' : 'Impressum';
    const icon = invite ? 'discord' : 'box-arrow-up-right';
    return `<div><a class="btn btn-outline-light" href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">
        <i class="bi bi-${icon} me-2" aria-hidden="true"></i>${label}</a></div>`;
}

function renderContent({ type, settings }, options) {
    if (siteTypes[type]?.live) return liveSiteContent({ type, settings }, options);
    if (type === 'discord' || type === 'imprint') return renderLink(type, settings.url);
    if (type === 'image') return siteImage(settings);
    if (type !== 'title' && type !== 'text') return richSiteContent(type, settings);
    if (typeof settings.text !== 'string' || !settings.text.trim()) return '';
    const text = escapeHtml(settings.text);
    return type === 'title' ? '<h2 class="minipage-title">' + text + '</h2>' : '<p class="minipage-text">' + text + '</p>';
}

export function renderSiteBlocks(blocks, options = {}) {
    if (!Array.isArray(blocks)) return '';
    // A countdown already includes the complete first event and its action.
    // Avoid repeating it in the next visible list. Keep standalone lists intact.
    let previousCountdown;
    return blocks.map(block => {
        if (!block?.settings) return '';
        const html = renderContent(block, { ...options, previousCountdown });
        if (!html) return '';
        const data = options.sources ? options.sources[block.type] : block.settings;
        previousCountdown = block.type === 'countdown' ? data?.items?.[0]?.target : undefined;
        return siteLayout(html, block);
    }).join('');
}

export function clearMiniPage() {
    generation++;
    stopWatchingTheme?.();
    stopWatchingTheme = null;
    changes?.close();
    changes = null;
    for (const id of ['login-minipage', 'member-minipage']) {
        const panel = document.getElementById(id);
        siteTimers(panel, false);
        applySiteTheme(panel, {}, true);
        panel.innerHTML = '';
        toggleElement(panel, false);
    }
}

export async function loadMiniPage() {
    clearMiniPage();
    const requested = generation;
    const viewer = state.currentUser;
    if (viewer?.privacyRequired) return;
    try {
        const res = await fetch(viewer ? '/api/site/member' : '/api/site');
        if (!res.ok) return;
        const page = await res.json();
        if (requested !== generation || viewer !== state.currentUser || viewer?.privacyRequired) return;
        if (page.mode !== 'public' && !(viewer && page.mode === 'members')) return;
        const version = res.headers?.get?.('X-Site-Events');
        if (version && typeof EventSource === 'function') {
            changes = new EventSource('/api/site/watch?v=' + encodeURIComponent(version));
            changes.onmessage = () => {
                if (requested === generation && viewer === state.currentUser) loadMiniPage();
            };
        }
        const html = siteLogo(page.theme) + renderSiteBlocks(page.blocks, { guest: !viewer });
        if (!html) return;
        const panel = document.getElementById(viewer ? 'member-minipage' : 'login-minipage');
        applySiteTheme(panel, page.theme, true);
        stopWatchingTheme = onThemeLoad(() => applySiteTheme(panel, page.theme, true));
        panel.innerHTML = html;
        toggleElement(panel, true);
        siteTimers(panel, true);
    } catch {
        // Network errors leave the classic entry in place.
    }
}
