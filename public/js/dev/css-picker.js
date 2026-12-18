/**
 * CSS picker tile of the dev panel: pick an element on the page and see its
 * selector, the components it uses and which design tokens its styles come
 * from; try a style on it (CSSOM, allowed by the CSP) and undo it again.
 */
import { registerActions } from '../core/actions.js';
import { escapeHtml, showToast } from '../core/ui.js';
import { hidePanel, refreshTile, showPanel } from './panel.js';

const MAX_DEPTH = 4;
// Computed property -> token names that can produce it
const TOKEN_KINDS = [
    { property: 'color', match: /^--(bg|text|border|accent|on|success|warning|danger|info|discord)/ },
    { property: 'background-color', match: /^--(bg|text|border|accent|on|success|warning|danger|info|discord)/ },
    { property: 'font-size', match: /^--font-size-/ },
    { property: 'padding', match: /^--space-/, sides: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'] },
    { property: 'margin', match: /^--space-/, sides: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'] },
    { property: 'gap', match: /^--space-/, sides: ['row-gap', 'column-gap'] },
    { property: 'border-radius', match: /^--radius/, sides: ['border-top-left-radius'] },
    { property: 'box-shadow', match: /^--shadow-/ }
];
// Values that say "nothing set": no token to look for
const EMPTY_VALUES = new Set(['', 'none', 'normal', '0px', 'rgba(0, 0, 0, 0)', 'transparent']);

let picked = null; // { element, applied: Set<string> }
let picking = null; // { outline, cleanup }

/**
 * Short CSS path of an element: an id ends the walk, otherwise tag and up to two classes.
 *
 * @param {Element} element
 * @returns {string} -> e.g. "nav > div.container > a.navbar-brand.brand-text".
 */
export function selectorPath(element) {
    const parts = [];
    for (let node = element; node && node.nodeType === 1 && parts.length < MAX_DEPTH; node = node.parentElement) {
        if (node.id) {
            parts.unshift(`#${node.id}`);
            break;
        }
        const classes = [...node.classList].slice(0, 2).map(name => `.${name}`).join('');
        parts.unshift(`${node.tagName.toLowerCase()}${classes}`);
    }
    return parts.join(' > ');
}

/** Every custom property the page's stylesheets define. */
function tokenNames() {
    const names = new Set();
    const walk = (rules) => {
        for (const rule of rules) {
            if (rule.cssRules) walk(rule.cssRules);
            if (!rule.style) continue;
            for (const name of rule.style) if (name.startsWith('--')) names.add(name);
        }
    };
    for (const sheet of document.styleSheets) {
        try {
            walk(sheet.cssRules);
        } catch {
            // A sheet of another origin cannot be read
        }
    }
    return [...names];
}

/** Class names styled by components.css. */
function componentClasses() {
    const classes = new Set();
    const sheet = [...document.styleSheets].find(entry => (entry.href || '').includes('/css/components.css'));
    if (!sheet) return classes;
    const walk = (rules) => {
        for (const rule of rules) {
            if (rule.cssRules) walk(rule.cssRules);
            for (const [, name] of (rule.selectorText || '').matchAll(/\.([\w-]+)/g)) classes.add(name);
        }
    };
    walk(sheet.cssRules);
    return classes;
}

/**
 * Computed styles of an element with the token that yields each value.
 *
 * @param {Element} element
 * @returns {Array<{ property: string, value: string, token: string|null }>}
 */
export function matchTokens(element) {
    const names = tokenNames();
    const computed = getComputedStyle(element);
    const probe = document.createElement('div');
    probe.className = 'dev-pick-probe';
    document.body.appendChild(probe);
    const resolve = (property, token) => {
        probe.style.setProperty(property, `var(${token})`);
        const value = getComputedStyle(probe).getPropertyValue(property);
        probe.style.removeProperty(property);
        return value;
    };
    try {
        return TOKEN_KINDS.map(({ property, match, sides }) => {
            const candidates = names.filter(name => match.test(name));
            const longhands = sides || [property];
            const values = longhands.map(side => computed.getPropertyValue(side));
            const tokens = values.map((value, index) => {
                if (EMPTY_VALUES.has(value)) return null;
                return candidates.find(name => resolve(longhands[index], name) === value) || null;
            });
            const shown = [...new Set(values)].join(' ');
            const found = [...new Set(tokens.filter(Boolean))];
            return { property, value: shown, token: found.length ? found.join(' / ') : null };
        }).filter(row => !EMPTY_VALUES.has(row.value));
    } finally {
        probe.remove();
    }
}

function renderPicker() {
    const choose = '<button type="button" class="btn btn-sm btn-primary" data-click="devPick"><i class="bi bi-cursor" aria-hidden="true"></i> Element wählen</button>';
    if (!picked || !picked.element.isConnected) {
        picked = null;
        return `<p class="dev-tile-note">Wähle ein Element auf der Seite; Esc bricht ab.</p><div class="dev-tile-row">${choose}</div>`;
    }
    const { element } = picked;
    const components = componentClasses();
    const chips = [...element.classList].map(name => `<span class="chip chip-sm ${components.has(name) ? 'chip-accent' : 'chip-info'}">.${escapeHtml(name)}</span>`).join('');
    const box = element.getBoundingClientRect();
    const rows = matchTokens(element).map(row => `
        <tr>
          <th scope="row">${escapeHtml(row.property)}</th>
          <td>${escapeHtml(row.value)}</td>
          <td class="${row.token ? 'dev-pick-token' : 'dev-pick-raw'}">${escapeHtml(row.token || 'kein Token')}</td>
        </tr>`).join('');
    return `
      <code class="dev-pick-selector">${escapeHtml(selectorPath(element))}</code>
      <p class="dev-tile-note">${Math.round(box.width)} × ${Math.round(box.height)} px · Komponenten aus components.css hervorgehoben</p>
      <div class="dev-tile-row">${chips || '<span class="dev-tile-note">keine Klassen</span>'}</div>
      <table class="dev-pick-table"><tbody>${rows}</tbody></table>
      <label class="dev-tile-label" for="dev-pick-style">Style ausprobieren (eigenschaft: wert; …)</label>
      <input type="text" class="form-control form-control-sm" id="dev-pick-style" placeholder="opacity: 0.5" autocomplete="off">
      <div class="dev-tile-row dev-pick-actions">
        <button type="button" class="btn btn-sm btn-secondary" data-click="devPickApply">Anwenden</button>
        <button type="button" class="btn btn-sm btn-ghost" data-click="devPickReset">Zurücksetzen</button>
        ${choose}
      </div>`;
}

export const PICKER_TILES = [
    { id: 'picker', title: 'CSS-Picker', icon: 'palette2', render: renderPicker }
];

/** Leave picking and bring the panel back. */
async function finishPicking(element) {
    if (!picking) return;
    const { cleanup, hidden } = picking;
    picking = null;
    cleanup();
    if (element) picked = { element, applied: new Set() };
    // Bootstrap ignores show() while the dialog still fades out
    await hidden;
    showPanel();
    await refreshTile('picker');
}

/** Listen first, then hide the panel: an early Escape or click is never lost. */
function startPicking() {
    const outline = document.createElement('div');
    outline.className = 'dev-pick-outline';
    document.body.appendChild(outline);
    const swallow = (event) => {
        event.preventDefault();
        event.stopPropagation();
    };
    const onMove = (event) => {
        const box = event.target.getBoundingClientRect();
        outline.style.top = `${box.top}px`;
        outline.style.left = `${box.left}px`;
        outline.style.width = `${box.width}px`;
        outline.style.height = `${box.height}px`;
    };
    const onClick = (event) => {
        swallow(event);
        finishPicking(event.target);
    };
    const onKey = (event) => {
        if (event.key !== 'Escape') return;
        swallow(event);
        finishPicking(null);
    };
    const blocked = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart'];
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
    blocked.forEach(type => window.addEventListener(type, swallow, true));
    picking = {
        hidden: hidePanel(),
        cleanup: () => {
            window.removeEventListener('mousemove', onMove, true);
            window.removeEventListener('click', onClick, true);
            window.removeEventListener('keydown', onKey, true);
            blocked.forEach(type => window.removeEventListener(type, swallow, true));
            outline.remove();
        }
    };
}

function applyStyle() {
    if (!picked) return;
    const input = document.getElementById('dev-pick-style');
    const declarations = input.value.split(';').map(part => part.trim()).filter(Boolean);
    for (const declaration of declarations) {
        const colon = declaration.indexOf(':');
        if (colon < 1) {
            showToast(`Ungültige Angabe: ${declaration}`, 'warning');
            continue;
        }
        const property = declaration.slice(0, colon).trim();
        picked.element.style.setProperty(property, declaration.slice(colon + 1).trim());
        picked.applied.add(property);
    }
}

function resetStyle() {
    if (!picked) return;
    picked.applied.forEach(property => picked.element.style.removeProperty(property));
    picked.applied.clear();
}

registerActions({
    devPick: () => startPicking(),
    devPickApply: () => applyStyle(),
    devPickReset: () => resetStyle()
});
