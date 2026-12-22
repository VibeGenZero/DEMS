/** Single page editor. The in-memory content survives network and revision failures. */
import { registerActions } from '../core/actions.js';
import { emptyState } from '../core/components.js';
import { onRouteLeave, setLeaveGuard } from '../core/router.js';
import { onThemeLoad } from '../core/pluginTheme.js';
import { state } from '../core/state.js';
import { escapeHtml, showConfirmDialog, showToast, toggleElement } from '../core/ui.js';
import { onMiniPageSessionEnd, renderSiteBlocks } from './minipage.js';
import { siteTypes } from './site-blocks.js';
import { siteTimers } from './site-live.js';
import { applySiteTheme, setSiteChoice, siteLogo, siteDesignControls, templateComparison, siteTemplateCopy } from './site-design.js';
import { blankBlockData, changeSiteRow, siteFields } from './site-fields.js';
import { createSiteHistory } from './site-history.js';
import { closeSiteMedia, openSiteMedia } from './site-media.js';

const root = '/api/site/editor';
const el = name => document.getElementById('site-' + name);
const modes = { classic: 'Klassisch', public: 'Öffentlich', members: 'Nur für Mitglieder' };
const audiences = { public: 'Alle', members: 'Mitglieder', roles: 'Bestimmte Rollen', hidden: 'Ausgeblendet' };
let edit;
let revision;
let published;
let versions = [];
let busy = false;
let generation = 0;
let dragging;
let bound = false;
let sources;
let designOnly;
let showDesign = false;
let template = 'gaming';
let assets = [];
let stopWatchingTheme;

function message(text) {
    el('message').textContent = text;
}

function status() {
    el('workspace').disabled = busy;
    el('reload').disabled = busy;
    el('save').disabled = busy || !edit?.dirty();
    el('publish').disabled = busy || designOnly || !edit || edit.dirty() || edit.content().mode === 'classic';
    if (!edit) return;
    el('undo').disabled = !edit.canUndo();
    el('redo').disabled = !edit.canRedo();
    el('add').disabled = edit.content().blocks.length >= 50;
    el('withdraw').disabled = published.mode === 'classic';
    el('status').textContent = (edit.dirty() ? 'Ungespeicherte Änderungen' : 'Entwurf ' + revision) +
        (designOnly ? ' · Nur Gestaltung' : ' · Live: ' + modes[published.mode]);
}

function preview() {
    const { blocks, mode, theme } = edit.content();
    const guest = el('as-guest').checked;
    const visible = guest ? blocks.filter(block => mode === 'public' && block.visibility === 'public') :
        blocks.filter(block => block.visibility !== 'hidden');
    if (!sources && (visible.some(block => siteTypes[block.type]?.live) || edit.selected()?.type === 'plugin')) {
        sources = {};
        const token = generation;
        api('/live').then(data => {
            if (generation !== token || !edit) return;
            sources = Object.fromEntries(data.blocks.map(block => [block.type, block.settings]));
            if (edit.selected()?.type === 'plugin') {
                const focused = document.activeElement === el('field');
                el('properties').innerHTML = properties();
                if (focused) el('field')?.focus();
            }
            preview();
        }).catch(() => {
            if (generation === token) message('Die Vorschau der Live-Daten ist gerade nicht verfügbar.');
        });
    }
    siteTimers(el('preview'), false);
    const design = guest && mode !== 'public' ? {} : theme;
    applySiteTheme(el('preview'), design);
    el('preview').innerHTML = siteLogo(design, assets) + renderSiteBlocks(visible, { guest, sources }) || emptyState({
        icon: guest ? 'person' : 'window-plus',
        title: guest ? 'Klassische Anmeldung' : 'Deine MiniPage',
        text: guest ? 'Für Gäste sind keine Inhalte sichtbar.' : 'Füge einen Titel, Text oder ein Bild hinzu.'
    });
    siteTimers(el('preview'), true);
    status();
}

function renderList() {
    el('blocks').innerHTML = edit.content().blocks.map(block => {
        const spec = siteTypes[block.type];
        const label = spec?.name ? block.settings?.title || block.settings?.text?.trim() || block.settings?.alt || spec.name :
            'Unbekannter Baustein';
        const id = escapeHtml(block.id);
        return `<li draggable="true" data-block="${id}">
            <button type="button" class="site-block" data-click="sitePick" data-id="${id}" aria-pressed="${block.id === edit.selected()?.id}">
                <i class="bi bi-${spec?.icon || 'question-circle'}" aria-hidden="true"></i>
                <span><strong>${escapeHtml(label)}</strong><small>${audiences[block.visibility]}</small></span>
                <i class="bi bi-grip-vertical" aria-hidden="true"></i>
            </button></li>`;
    }).join('');
}

function properties() {
    const block = edit.selected();
    if (!block) return '<p class="text-secondary">Wähle einen Baustein aus, um ihn zu bearbeiten.</p>';
    const { visibility, order } = block;
    const field = siteFields(block, sources);
    const count = edit.content().blocks.length;
    return field + `<label class="site-stack">Sichtbarkeit
        <select class="form-select" data-change="siteVisibility" id="site-visibility">
            ${Object.entries(audiences).map(([key, text]) => `<option value="${key}"${visibility === key ? ' selected' : ''}>${text}</option>`).join('')}
        </select></label>
        ${visibility === 'roles' ? `<label class="site-stack">Discord-Rollen-IDs, mit Komma trennen
            <input id="site-role-ids" class="form-control" data-input="siteRoles" value="${escapeHtml((block.roleIds || []).join(', '))}"></label>` : ''}
        <div class="site-actions">
            <button class="btn btn-ghost btn-icon" data-click="siteUp" type="button" aria-label="Nach oben" title="Nach oben" ${order === 0 ? 'disabled' : ''}><i class="bi bi-arrow-up" aria-hidden="true"></i></button>
            <button class="btn btn-ghost btn-icon" data-click="siteDown" type="button" aria-label="Nach unten" title="Nach unten" ${order === count - 1 ? 'disabled' : ''}><i class="bi bi-arrow-down" aria-hidden="true"></i></button>
            <button class="btn btn-secondary btn-sm" data-click="siteCopy" type="button" ${count >= 50 ? 'disabled' : ''}>Duplizieren</button>
            <button class="btn btn-ghost btn-icon" data-click="siteRemove" type="button" aria-label="Baustein entfernen" title="Baustein entfernen"><i class="bi bi-trash" aria-hidden="true"></i></button>
        </div>`;
}

function render() {
    const mode = edit.content().mode;
    el('mode').value = mode;
    el('mode-help').textContent = {
        classic: 'Die klassische Anmeldung bleibt aktiv. Wähle eine andere Startseite, um deinen Entwurf zu veröffentlichen.',
        public: 'Gäste sehen öffentliche Bausteine neben der Anmeldung. Mitglieder sehen ihre Inhalte über den Events.',
        members: 'Nur angemeldete Mitglieder sehen die Seite über den Events. Gäste sehen die klassische Anmeldung.'
    }[mode];
    renderList();
    el('properties').innerHTML = properties();
    if (designOnly) el('mode-help').textContent = 'Die Vorschau zeigt Beispieltext. Du kannst die Gestaltung des Entwurfs speichern. Die Redaktion veröffentlicht die Seite.';
    toggleElement(el('design-panel'), showDesign);
    if (showDesign) el('design-panel').innerHTML = siteDesignControls(edit.content(), assets, designOnly, template);
    preview();
}

function historyList() {
    el('versions').innerHTML = versions.map(row => `<div class="site-toolbar">
        <span>Version ${row.revision} · ${modes[row.mode]} · ${new Date(row.updatedAt).toLocaleString('de-DE')}</span>
        <button class="btn btn-sm btn-secondary" type="button" data-click="siteRestore" data-revision="${row.revision}">Als Entwurf wiederherstellen</button>
        </div>`).join('') || '<p class="mb-0 text-secondary">Noch keine Veröffentlichung.</p>';
}

async function api(path, method = 'GET', body) {
    const url = path === '/design' ? '/api/site/design' : root + path;
    const res = await fetch(url, { method, headers: method === 'GET' ? {} :
        { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
        body: body && JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Die Anfrage ist fehlgeschlagen.');
    return data;
}

async function perform(work) {
    if (busy) return;
    const token = generation;
    busy = true;
    message('');
    status();
    try {
        const apply = await work();
        if (token === generation) apply();
    } catch (error) {
        if (token !== generation) return;
        const reason = error instanceof TypeError || error instanceof SyntaxError ? 'Keine Verbindung zum Server.' : error.message;
        message(reason + (edit ? ' Deine Eingaben bleiben erhalten.' : ' Bitte lade die Seite erneut.'));
        if (!edit) el('status').textContent = 'Entwurf nicht verfügbar';
    } finally {
        if (token === generation) {
            busy = false;
            status();
        }
    }
}

function load() {
    return perform(async () => {
        if (designOnly) {
            const data = await api('/design');
            return () => {
                revision = data.revision;
                published = { mode: 'classic' };
                assets = data.assets;
                template = data.theme.template || 'gaming';
                showDesign = true;
                edit = createSiteHistory({ ...siteTemplateCopy('minimal'), theme: data.theme,
                    blocks: [{ id: 'preview', order: 0, type: 'title', settings: { text: 'Beispiel für einen Titel' }, visibility: 'public' },
                        { id: 'paragraph', order: 1, type: 'text', settings: { text: 'So erscheint ein Absatz auf der MiniPage.' }, visibility: 'public' }] });
                toggleElement(el('workspace'), true);
                render();
            };
        }
        const [draft, live, snapshots] = await Promise.all([api('/draft'), api('/published'), api('/history')]);
        return () => {
            revision = draft.revision;
            template = draft.theme.template || 'gaming';
            sources = null;
            edit = createSiteHistory(draft);
            published = live;
            versions = snapshots;
            toggleElement(el('workspace'), true);
            render();
            historyList();
        };
    });
}

async function write(kind, source) {
    if (!edit || busy || (designOnly && kind !== 'save')) return;
    const questions = {
        publish: ['Gespeicherten Entwurf jetzt veröffentlichen?', 'Veröffentlichen'],
        withdraw: ['Zur klassischen Anmeldung zurückkehren? Der Entwurf bleibt erhalten.', 'Zurückziehen'],
        restore: ['Aktuellen Entwurf mit Version ' + source + ' ersetzen? Die Live-Seite bleibt erhalten.', 'Wiederherstellen']
    };
    if (kind === 'publish' && (edit.dirty() || edit.content().mode === 'classic')) return;
    const token = generation;
    if (questions[kind] && !await showConfirmDialog(...questions[kind], { danger: kind !== 'publish' })) return;
    if (token !== generation) return;
    return perform(async () => {
        const data = { revision };
        let page;
        if (kind === 'save') page = designOnly ? await api('/design', 'PUT', { theme: edit.content().theme, revision }) :
            await api('/draft', 'PUT', { ...edit.content(), revision });
        if (kind === 'publish') page = await api('/published', 'POST', data);
        if (kind === 'withdraw') page = await api('/published', 'DELETE', data);
        if (kind === 'restore') page = await api('/history/' + source + '/restore', 'POST', data);
        return () => {
            revision = page.revision;
            if (kind === 'save') edit.markSaved();
            if (kind === 'restore') edit = createSiteHistory(page);
            if (kind === 'publish') versions.unshift(page);
            if (kind === 'publish' || kind === 'withdraw') published = page;
            render();
            historyList();
            showToast({ save: 'Entwurf gespeichert.', restore: 'Version als Entwurf geladen.',
                publish: 'MiniPage veröffentlicht.', withdraw: 'Veröffentlichung zurückgezogen.' }[kind], 'success');
        };
    });
}

function move(id, index) {
    if (busy) return;
    edit.move(id, index);
    render();
    el('blocks').querySelector?.('[aria-pressed="true"]')?.focus();
}

// Lay text out at the chosen width even when the editor itself is on a phone.
function fitPreview() {
    const pane = el('preview');
    const width = { phone: 375, tablet: 768, desktop: 1200 }[pane.dataset.width];
    const available = el('frame').clientWidth;
    const scale = width && available ? Math.min(1, available / width) : 1;
    pane.style.setProperty('--site-preview-width', width ? width + 'px' : '100%');
    pane.style.setProperty('--site-preview-scale', String(scale));
    el('scale').textContent = width ? width + ' px · ' + Math.round(100 * scale) + ' % · Erneut wählen zum Einpassen' : '';
}

function bindEditor() {
    if (bound) return;
    bound = true;
    el('new-type').innerHTML = Object.entries(siteTypes).map(([type, spec]) =>
        '<option value="' + type + '">' + escapeHtml(spec.name) + '</option>').join('');
    if (typeof ResizeObserver === 'function') new ResizeObserver(fitPreview).observe(el('frame'));
    const list = el('blocks');
    list.addEventListener('dragstart', event => {
        dragging = event.target.closest('[data-block]')?.dataset.block;
        if (dragging) event.dataTransfer.setData('text/plain', dragging);
    });
    list.addEventListener('dragover', event => { if (dragging) event.preventDefault(); });
    list.addEventListener('dragend', () => { dragging = null; });
    list.addEventListener('drop', event => {
        const target = event.target.closest('[data-block]');
        if (!target || !dragging) return;
        event.preventDefault();
        move(dragging, edit.content().blocks.findIndex(block => block.id === target.dataset.block));
        dragging = null;
    });
    window.addEventListener('beforeunload', event => {
        if (edit?.dirty()) {
            event.preventDefault();
            event.returnValue = '';
        }
    });
}

export function confirmLeavingWebsite() {
    if (busy && edit) return false;
    return !edit?.dirty() || showConfirmDialog('Ungespeicherte Änderungen am Entwurf verwerfen?', 'Verwerfen');
}

function leave() {
    onMiniPageSessionEnd(null);
    stopWatchingTheme?.();
    stopWatchingTheme = null;
    generation++;
    busy = false;
    edit = null;
    published = null;
    dragging = null;
    versions = [];
    sources = null;
    assets = [];
    showDesign = false;
    el('design-panel').innerHTML = '';
    el('design-open').setAttribute('aria-expanded', 'false');
    applySiteTheme(el('preview'), {});
    siteTimers(el('preview'), false);
    closeSiteMedia();
    for (const id of ['blocks', 'properties', 'versions', 'preview']) el(id).innerHTML = '';
    el('status').textContent = '';
    message('');
    status();
    toggleElement(el('workspace'), false);
}

export function showWebsiteEditor() {
    document.getElementById('website-section').style.display = 'block';
    if (edit || busy) return;
    const user = state.currentUser;
    designOnly = !user.isAdmin && !user.permissions?.includes('site.edit');
    document.getElementById('website-section').classList.toggle('site-designer', designOnly);
    toggleElement(el('design-open'), !designOnly && (user.isAdmin || user.permissions?.includes('site.design')));
    bindEditor();
    stopWatchingTheme = onThemeLoad(() => {
        if (edit) render();
    });
    setLeaveGuard(confirmLeavingWebsite);
    onRouteLeave(leave);
    onMiniPageSessionEnd(() => {
        leave();
        el('reload').disabled = true;
        el('status').textContent = 'Sitzung beendet. Bitte melde dich erneut an.';
    });
    el('status').textContent = 'Entwurf wird geladen …';
    el('as-guest').checked = false;
    return load();
}

function add(block) {
    if (edit.content().blocks.length >= 50) return showToast('Höchstens 50 Bausteine sind möglich.', 'warning');
    edit.add({ ...block, visibility: siteTypes[block.type]?.members ? 'members' : 'public' });
    render();
    el('field')?.focus();
}

function media() {
    return openSiteMedia(({ id, alt, kind }) => add({ type: 'image', settings: { mediaId: id, alt, kind } }));
}

function updateRow(index, change) {
    edit.update({ settings: changeSiteRow(edit.selected(), index, change) });
    render();
}

registerActions({
    siteDesignPanel: button => {
        if (showDesign) {
            showDesign = false;
            button.setAttribute('aria-expanded', 'false');
            render();
            return;
        }
        return perform(async () => {
            const data = await api('/design');
            return () => {
                assets = data.assets;
                showDesign = true;
                button.setAttribute('aria-expanded', 'true');
                render();
            };
        });
    },
    siteCompare: field => {
        template = field.value;
        el('comparison').textContent = templateComparison(template, edit.content(), designOnly);
    },
    siteApplyTemplate: async () => {
        const copy = siteTemplateCopy(template);
        const { appearance } = edit.content().theme;
        if (appearance) copy.theme.appearance = appearance;
        const token = generation;
        if (!await showConfirmDialog(templateComparison(template, edit.content(), designOnly), 'Übernehmen') || token !== generation) return;
        if (designOnly) edit.setTheme(copy.theme);
        else edit.useTemplate(copy);
        render();
    },
    siteThemeSource: field => {
        if (!['auto', 'app', 'page'].includes(field.value)) return;
        const theme = { ...edit.content().theme };
        if (field.value === 'auto') delete theme.appearance;
        else theme.appearance = field.value;
        edit.setTheme(theme);
        render();
        el('theme-source').focus();
    },
    siteDesignChoice: field => {
        edit.setTheme(setSiteChoice(edit.content().theme, field.dataset.field, field.value));
        preview();
    },
    siteResetDesign: () => { edit.setTheme({}); render(); },
    siteToggleColors: field => {
        const theme = edit.content().theme;
        const colors = field.checked ? theme.colors || siteTemplateCopy(theme.template || 'minimal').theme.colors ||
            siteTemplateCopy('minimal').theme.colors : null;
        edit.setTheme(setSiteChoice(theme, 'colors', colors));
        render();
        el('custom-colors').focus();
    },
    siteColor: field => {
        const theme = edit.content().theme;
        const key = field.dataset.field;
        edit.setTheme(setSiteChoice(theme, 'colors', { ...theme.colors, [key]: field.value }), key);
        el('color-' + key).textContent = field.value.toUpperCase();
        preview();
    },
    openSiteMedia: media,
    siteReload: async () => { if (await confirmLeavingWebsite()) return load(); },
    siteSave: () => write('save'),
    sitePublish: () => write('publish'),
    siteWithdraw: () => write('withdraw'),
    siteRestore: button => write('restore', button.dataset.revision),
    siteHistory: button => {
        const visible = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(visible));
        toggleElement(el('history-panel'), visible);
    },
    siteAdd: () => {
        const type = el('new-type').value;
        if (type === 'image') return media();
        add({ type, settings: blankBlockData(type) });
    },
    siteMode: field => { edit.setMode(field.value); render(); },
    sitePick: button => { edit.select(button.dataset.id); render(); el('field')?.focus(); },
    siteUndo: () => { edit.undo(); render(); },
    siteRedo: () => { edit.redo(); render(); },
    siteCopy: () => { edit.duplicate(edit.selected().id); render(); el('field')?.focus(); },
    siteRemove: () => { edit.remove(edit.selected().id); render(); el('add').focus(); },
    siteUp: () => move(edit.selected().id, edit.selected().order - 1),
    siteDown: () => move(edit.selected().id, edit.selected().order + 1),
    siteVisibility: field => { edit.update({ visibility: field.value }); render(); el('visibility')?.focus(); },
    siteRoles: field => {
        edit.update({ roleIds: field.value.split(',').map(id => id.trim()).filter(Boolean) }, 'roles');
        status();
    },
    siteAppendItem: () => {
        updateRow(-1, 'add');
        const items = el('properties').querySelectorAll('fieldset.site-item');
        items[items.length - 1]?.querySelector('input,textarea,button')?.focus();
    },
    siteDeleteItem: button => {
        updateRow(Number(button.dataset.index), 'remove');
        el('properties').querySelector('[data-click="siteAppendItem"]')?.focus();
    },
    siteLayoutChoice: field => {
        edit.update({ [field.dataset.property]: field.value });
        preview();
    },
    sitePluginBlock: field => {
        if (edit.selected()?.type !== 'plugin') return;
        const row = sources?.plugin?.items?.[field.value];
        edit.update({ settings: row ? { pluginId: row.pluginId, blockId: row.blockId } : {} });
        preview();
    },
    siteLimit: field => {
        edit.update({ settings: { limit: Number(field.value) } }, 'limit');
        preview();
    },
    siteFieldMedia: button => {
        const index = Number(button.dataset.index);
        const block = edit.selected();
        return openSiteMedia(({ id, alt, kind }) => {
            if (block === edit.selected()) updateRow(index, { mediaId: id, alt, kind });
            else showToast('Wähle das Bild bitte für den aktuellen Baustein erneut aus.', 'info');
        });
    },
    siteDetach: button => updateRow(Number(button.dataset.index), { mediaId: '', alt: '', kind: '' }),
    siteEditText: field => {
        const key = field.dataset?.key || 'text';
        const index = Number(field.dataset?.index ?? -1);
        const settings = changeSiteRow(edit.selected(), index, { [key]: field.value });
        edit.update({ settings }, key + index);
        renderList();
        preview();
    },
    siteWidth: button => {
        const width = button.getAttribute('aria-pressed') === 'true' ? 'auto' : button.dataset.width;
        el('preview').dataset.width = width;
        for (const item of document.querySelectorAll('[data-click="siteWidth"]')) {
            item.setAttribute('aria-pressed', String(item.dataset.width === width));
        }
        fitPreview();
    },
    siteGuest: preview,
    siteExpand: button => {
        const expanded = button.getAttribute('aria-pressed') !== 'true';
        button.setAttribute('aria-pressed', String(expanded));
        button.textContent = expanded ? 'Bearbeiten' : 'Vergrößern';
        el('workspace').classList.toggle('site-expanded', expanded);
    }
});
