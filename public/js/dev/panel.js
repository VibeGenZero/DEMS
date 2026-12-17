/**
 * Dev panel (dev mock mode only, docs/superpowers/specs/2026-12-16-dev-panel-design.md).
 *
 * core/boot.js imports this module only when /api/server-info answers
 * `devMock: true`. A floating button and Ctrl+Shift+D open one dialog with
 * every dev tool as a tile; nothing is nested. The panel also sets
 * `window.dems`, the bridge the code executor (/dev/console/) works with.
 */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { escapeHtml, showToast } from '../core/ui.js';
import { BASIC_TILES } from './panel-tiles.js';
import { RELEASE_TILES } from './release-tile.js';
import { PICKER_TILES } from './css-picker.js';
import { API_TILES, recordFetch } from './api-tile.js';

const PANEL_ID = 'dev-panel';
// Tile order in the grid
const tiles = () => [...BASIC_TILES.slice(0, 2), ...RELEASE_TILES, ...PICKER_TILES, ...API_TILES, ...BASIC_TILES.slice(2)];

let initialized = false;
// The next show reuses the drawn tiles (after the CSS picker)
let keepTiles = false;

/**
 * Request with JSON and the CSRF token; never throws for HTTP errors.
 *
 * @param {string} method -> HTTP method.
 * @param {string} path -> Same-origin path, e.g. /api/dev/state.
 * @param {Object} [body] -> JSON body.
 * @returns {Promise<{ status: number, ms: number, data: any }>}
 */
export async function devApi(method, path, body) {
    const started = performance.now();
    const headers = { 'X-CSRF-TOKEN': state.csrfToken };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = text;
    try {
        data = text ? JSON.parse(text) : null;
    } catch {
        // Not JSON: keep the text
    }
    return { status: res.status, ms: Math.round(performance.now() - started), data };
}

function modal() {
    return bootstrap.Modal.getOrCreateInstance(document.getElementById(PANEL_ID));
}

/** Hide the dialog for a moment (the CSS picker needs the page). */
export function hidePanel() {
    return new Promise(resolve => {
        const element = document.getElementById(PANEL_ID);
        // _isShown is set at show() already; the class "show" only after the backdrop faded in
        if (!modal()._isShown) return resolve();
        element.addEventListener('hidden.bs.modal', () => resolve(), { once: true });
        // Bootstrap ignores hide() while the dialog still fades in: hide once it is shown
        if (modal()._isTransitioning) element.addEventListener('shown.bs.modal', () => modal().hide(), { once: true });
        else modal().hide();
    });
}

/** Show the dialog again without redrawing the tiles. */
export function showPanel() {
    keepTiles = true;
    modal().show();
}

/** Draw one tile; a failing tile shows its error and leaves the others alone. */
async function renderTile(tile, body) {
    try {
        body.innerHTML = await tile.render();
        if (tile.mount) tile.mount(body);
    } catch (err) {
        body.innerHTML = `<p class="dev-tile-error">${escapeHtml(err.message)}</p>`;
    }
}

/** Redraw one tile by id (after an action changed what it shows). */
export async function refreshTile(id) {
    const tile = tiles().find(entry => entry.id === id);
    const body = document.querySelector(`#dev-tile-${id} .dev-tile-body`);
    if (!tile || !body) return;
    const hadFocus = body.contains(document.activeElement);
    await renderTile(tile, body);
    // The focused button is gone with the redraw: keep the focus in the dialog, so Escape still closes it
    if (hadFocus && !body.contains(document.activeElement)) document.getElementById(PANEL_ID).focus();
}

/**
 * Draw the tiles. The grid is built once; tiles with `keep` (the console
 * iframe) are drawn only the first time, so their content survives reopening.
 */
function renderGrid() {
    const grid = document.getElementById('dev-panel-grid');
    const firstTime = grid.childElementCount === 0;
    if (firstTime) grid.innerHTML = tiles().map(tile => `
        <section class="card dev-tile${tile.wide ? ' dev-tile-wide' : ''}" id="dev-tile-${escapeHtml(tile.id)}">
          <h3 class="dev-tile-title"><i class="bi bi-${escapeHtml(tile.icon)}" aria-hidden="true"></i> ${escapeHtml(tile.title)}</h3>
          <div class="dev-tile-body"></div>
        </section>`).join('');
    return Promise.all(tiles()
        .filter(tile => firstTime || !tile.keep)
        .map(tile => renderTile(tile, grid.querySelector(`#dev-tile-${tile.id} .dev-tile-body`))));
}

function openPanel() {
    modal().show();
}

function buildMarkup() {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'dev-panel-button';
    button.className = 'btn btn-primary btn-icon dev-panel-button';
    button.dataset.click = 'devOpenPanel';
    button.title = 'Dev-Panel (Strg+Shift+D)';
    button.setAttribute('aria-label', 'Dev-Panel öffnen');
    button.innerHTML = '<i class="bi bi-tools" aria-hidden="true"></i>';

    const dialog = document.createElement('div');
    dialog.className = 'modal fade dev-panel';
    dialog.id = PANEL_ID;
    dialog.tabIndex = -1;
    dialog.setAttribute('aria-labelledby', 'dev-panel-title');
    dialog.innerHTML = `
      <div class="modal-dialog modal-xl modal-dialog-scrollable modal-fullscreen-lg-down dev-panel-dialog">
        <div class="modal-content">
          <div class="modal-header">
            <h2 class="modal-title dev-panel-heading" id="dev-panel-title"><i class="bi bi-tools" aria-hidden="true"></i> Dev-Panel</h2>
            <span class="chip chip-sm chip-warning">Mock-Modus</span>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Schließen"></button>
          </div>
          <div class="modal-body"><div class="dev-panel-grid" id="dev-panel-grid"></div></div>
        </div>
      </div>`;
    dialog.addEventListener('show.bs.modal', () => {
        if (keepTiles) {
            keepTiles = false;
            return;
        }
        renderGrid();
    });
    document.body.append(button, dialog);
}

function addStylesheet() {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/css/dev-panel.css';
    document.head.appendChild(link);
}

/** Start the dev panel; repeated calls do nothing. */
export function initDevPanel() {
    if (initialized) return;
    initialized = true;
    addStylesheet();
    buildMarkup();
    recordFetch();
    window.dems = {
        state,
        showToast,
        api: devApi,
        navigate: (hash) => { location.hash = hash; },
        $: (selector) => document.querySelector(selector),
        $$: (selector) => [...document.querySelectorAll(selector)]
    };
    document.addEventListener('keydown', (event) => {
        if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'd') {
            event.preventDefault();
            openPanel();
        }
    });
}

registerActions({
    devOpenPanel: () => openPanel()
});
