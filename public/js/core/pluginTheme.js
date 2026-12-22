/**
 * Client-side theme preview and reload (`ui.theme`) for plugins with the
 * `theme` permission, plus the core preview bar (`#design-preview-bar`).
 */
import { registerActions } from './actions.js';
import { state } from './state.js';
import { showElement, toggleElement } from './ui.js';

let previewVersion = 0;
let reloadVersion = 0;
let previewActive = false;

/**
 * Whether the `?design=standard` escape hatch disabled custom themes on boot.
 *
 * @returns {boolean}
 */
export function isStandardDesign() {
    return document.documentElement.getAttribute('data-design') === 'standard';
}

/** An empty, disabled or inaccessible sheet leaves the built-in MiniPage templates intact. */
export function hasThemeStyles() {
    if (isStandardDesign()) return false;
    const link = document.getElementById('custom-theme');
    try {
        return Boolean(link && !link.disabled && link.sheet?.cssRules?.length);
    } catch {
        return false;
    }
}

/** Re-evaluate the preview when a tab switches between draft and published styles. */
export function onThemeLoad(update) {
    const link = document.getElementById('custom-theme');
    link?.addEventListener?.('load', update);
    link?.addEventListener?.('error', update);
    return () => {
        link?.removeEventListener?.('load', update);
        link?.removeEventListener?.('error', update);
    };
}

function setThemeHref(href) {
    const link = document.getElementById('custom-theme');
    if (!link || isStandardDesign()) return;
    link.href = href;
    link.setAttribute?.('href', href);
}

/**
 * Switch this tab's `#custom-theme` link to `/theme-preview.css?v=<n>` and
 * show the core preview bar. No-op when `?design=standard` is active.
 *
 * @returns {void}
 */
export function showThemePreview() {
    if (isStandardDesign()) return;
    previewActive = true;
    previewVersion += 1;
    setThemeHref(`/theme-preview.css?v=${previewVersion}`);
    const bar = document.getElementById('design-preview-bar');
    if (bar) showElement(bar);
}

/**
 * Restore `/theme.css` on `#custom-theme` and hide the core preview bar.
 *
 * @returns {void}
 */
export function hideThemePreview() {
    previewActive = false;
    setThemeHref('/theme.css');
    const bar = document.getElementById('design-preview-bar');
    if (bar) toggleElement(bar, false);
}

/**
 * Force-reload `/theme.css` with a cache-busting query after publish or reset.
 *
 * @returns {void}
 */
export function reloadTheme() {
    reloadVersion += 1;
    setThemeHref(`/theme.css?v=${reloadVersion}`);
}

/**
 * Build `ui.theme` for a plugin.
 *
 * @param {string[]} permissions -> Granted permissions of the plugin.
 * @returns {Readonly<{ showPreview(options?: { refreshOnly?: boolean }): void, hidePreview(): void, reload(): void, isStandardMode(): boolean }>}
 */
export function createThemeUi(permissions) {
    const hasTheme = Array.isArray(permissions) && permissions.includes('theme');
    const requirePerm = () => {
        if (!hasTheme) throw new Error('ui.theme needs the permission theme');
    };
    return Object.freeze({
        showPreview({ refreshOnly = false } = {}) {
            requirePerm();
            if (!state.currentUser || !state.currentUser.isAdmin) {
                throw new Error('ui.theme is for admins only');
            }
            if (!refreshOnly || previewActive) showThemePreview();
        },
        hidePreview() {
            requirePerm();
            hideThemePreview();
        },
        reload() {
            requirePerm();
            reloadTheme();
        },
        isStandardMode() {
            requirePerm();
            return isStandardDesign();
        }
    });
}

registerActions({
    endDesignPreview: () => hideThemePreview()
});
