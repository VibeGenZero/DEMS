/**
 * Markup helpers for the library components that need more than a class
 * name: avatars, lists, forms and dialogs. Styles:
 * public/css/components.css; examples: styleguide (#debug).
 */
import { escapeHtml } from './ui.js';

const AVATAR_SIZES = ['sm', 'lg', 'xl'];
const ICON_NAME = /^[a-z0-9-]+$/;
const CHIP_TONES = ['success', 'warning', 'danger', 'info', 'accent'];
// What can stand for a word: a letter, a digit or an emoji, never a bracket or dash
const INITIAL = /[\p{L}\p{N}\p{Extended_Pictographic}]/u;

/** A real hash link preserves Back, opening in a new tab and the router's editor guard. */
export function backLink(route, label) {
    return `<a class="btn btn-back" href="#${escapeHtml(route)}"><i class="bi bi-arrow-left" aria-hidden="true"></i>${escapeHtml(label)}</a>`;
}

/**
 * Initials of a display name.
 *
 * @param {string} name -> Display name, e.g. from Discord.
 * @returns {string} -> First letter, digit or emoji of the first two words that have one, in upper case; "?" if none has.
 */
export function initialsOf(name) {
    // Spread keeps an emoji or an accented letter in one piece
    const initials = String(name ?? '').trim().split(/\s+/)
        .map(word => [...word].find(char => INITIAL.test(char)))
        .filter(Boolean);
    if (initials.length === 0) return '?';
    return initials.slice(0, 2).map(char => char.toUpperCase()).join('');
}

/**
 * Avatar markup: the image, or a tile with initials when there is no image.
 * A broken image turns into the same tile (data-fallback="initials").
 *
 * @param {Object} [options] -> Avatar data.
 * @param {string} [options.url] -> Image address.
 * @param {string} [options.name] -> Display name; used for initials, alt and title.
 * @param {string} [options.size] -> "sm" (24 px), "lg" (64 px), "xl" (96 px); default 36 px.
 * @returns {string} -> HTML of one element.
 */
export function avatar({ url, name, size } = {}) {
    const classes = `avatar${AVATAR_SIZES.includes(size) ? ` avatar-${size}` : ''}`;
    const label = escapeHtml(String(name ?? ''));
    const initials = escapeHtml(initialsOf(name));
    if (typeof url === 'string' && url.trim()) {
        return `<img class="${classes}" src="${escapeHtml(url)}" alt="${label}" title="${label}" data-fallback="initials" data-initials="${initials}">`;
    }
    return `<span class="${classes} avatar-initials" title="${label}">${initials}</span>`;
}

/**
 * Empty state: what a list shows instead of nothing.
 *
 * @param {Object} [options] -> Content.
 * @param {string} [options.icon] -> Bootstrap icon name without "bi-", e.g. "calendar-x".
 * @param {string} [options.title] -> Headline (plain text).
 * @param {string} [options.text] -> One explaining sentence (plain text).
 * @param {string} [options.action] -> Ready button HTML built by the caller. Inserted as it is, because action names must be literal in the markup; the caller escapes its values.
 * @returns {string} -> HTML of the block.
 */
export function emptyState({ icon = 'inbox', title, text = '', action = '' } = {}) {
    const iconName = ICON_NAME.test(icon) ? icon : 'inbox';
    const textHtml = text ? `<p class="empty-state-text">${escapeHtml(String(text))}</p>` : '';
    return `<div class="empty-state"><div class="empty-state-icon"><i class="bi bi-${iconName}"></i></div><h3 class="empty-state-title">${escapeHtml(String(title ?? ''))}</h3>${textHtml}${action}</div>`;
}

/** Description or validation message, referenced by the field's aria-describedby. */
export function fieldHint(id, text, { invalid = false } = {}) {
    const classes = invalid ? 'invalid-feedback d-block' : 'form-text';
    return `<div class="${classes}" id="${escapeHtml(id)}">${escapeHtml(text)}</div>`;
}

/** Link an error without replacing existing help or modifying the input value. */
export function markFieldError(input, feedbackId, invalid) {
    if (!input) return;
    input.classList.toggle('is-invalid', invalid);
    input.setAttribute('aria-invalid', String(invalid));
    const ids = new Set((input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    if (invalid) ids.add(feedbackId);
    else ids.delete(feedbackId);
    if (ids.size) input.setAttribute('aria-describedby', [...ids].join(' '));
    else input.removeAttribute?.('aria-describedby');
}

/** Always include the status as text so the icon and colour are optional. */
export function statusChip(text, { tone, icon } = {}) {
    const variant = CHIP_TONES.includes(tone) ? ` chip-${tone}` : '';
    const symbol = icon && ICON_NAME.test(icon) ? `<i class="bi bi-${icon}" aria-hidden="true"></i>` : '';
    return `<span class="chip chip-sm${variant}">${symbol}${escapeHtml(text)}</span>`;
}

/** Announce loading once. The repeated placeholder cells carry no content. */
export function tableSkeleton({ label, rows = 3, columns = 3 }) {
    const cell = '<td><div class="skeleton skeleton-text"></div><div class="skeleton skeleton-text is-short"></div></td>';
    const row = `<tr>${cell.repeat(columns)}<td class="data-table-actions"><div class="skeleton skeleton-chip"></div></td></tr>`;
    return `<p class="text-secondary mb-0" role="status">${escapeHtml(label)}</p>
        <table class="data-table" aria-hidden="true"><tbody>${row.repeat(rows)}</tbody></table>`;
}

/** Like emptyState, action is trusted button markup with a literal data-click. */
export function loadError({ title, text = '', action }) {
    return `<div class="load-error">
        <div role="alert">
            <h3><i class="bi bi-exclamation-triangle me-2" aria-hidden="true"></i>${escapeHtml(title)}</h3>
            ${text ? `<p class="mb-0">${escapeHtml(text)}</p>` : ''}
        </div>
        ${action}
    </div>`;
}

/** Bootstrap dismiss button first, followed by the caller's trusted action markup. */
export function dialogFooter({ cancelLabel = 'Abbrechen', action }) {
    return `<div class="modal-footer">
        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${escapeHtml(cancelLabel)}</button>
        ${action}
    </div>`;
}
