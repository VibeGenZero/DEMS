/** The library is a panel inside the editor. Only the server can release an asset. */
import { state } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { emptyState } from '../core/components.js';
import { escapeHtml, showConfirmDialog, showToast, toggleElement } from '../core/ui.js';
import { bannerFileProblem } from '../admin/wizard-banner.js';

const root = '/api/site/media';
const labels = { logo: 'Logo', banner: 'Banner', favicon: 'Favicon', gallery: 'Galeriebild' };
const el = id => document.getElementById('site-media-' + id);
let items = [];
let choose;
let request = 0;

export function renderMediaItems(rows, query) {
    const search = query.trim().toLocaleLowerCase('de');
    const filtered = rows.filter(item => (item.alt + ' ' + labels[item.kind]).toLocaleLowerCase('de').includes(search));
    if (!filtered.length) return emptyState({ icon: 'images', title: search ? 'Keine passenden Bilder' : 'Noch keine Bilder',
        text: search ? 'Versuche einen anderen Suchbegriff.' : 'Lade dein erstes Bild mit einer kurzen Beschreibung hoch.' });
    return filtered.map(item => {
        const id = escapeHtml(item.id);
        const alt = escapeHtml(item.alt);
        const released = item.visibility === 'public';
        const usage = item.usage || [];
        return `<article class="site-asset">
            <img src="${root}/${id}/preview" loading="lazy" alt="${alt}">
            <div class="site-asset-info">
                <strong>${alt}</strong>
                <span class="text-secondary">${labels[item.kind]} · ${item.width} × ${item.height} · ${Math.ceil(item.bytes / 1024)} KB</span>
                <span>${released ? 'Öffentlich' : 'Privat · nur Redaktion'}</span>
                ${usage.length ? `<small>Verwendet in ${usage.map(escapeHtml).join(', ')}</small>` : ''}
                <div class="site-actions">
                    <button class="btn btn-sm btn-accent" type="button" data-click="chooseSiteMedia" data-id="${id}">Einfügen</button>
                    <button class="btn btn-sm btn-secondary" type="button" data-click="releaseSiteMedia" data-id="${id}">${released ? 'Privat stellen' : 'Freigeben'}</button>
                    <button class="btn btn-icon btn-ghost" type="button" data-click="deleteSiteMedia" data-id="${id}"
                        aria-label="Bild löschen – ${alt}" ${usage.length ? 'disabled' : ''}><i class="bi bi-trash" aria-hidden="true"></i></button>
                </div>
            </div>
        </article>`;
    }).join('');
}

function render() {
    el('list').innerHTML = renderMediaItems(items, el('search').value);
}

export function closeSiteMedia() {
    request++;
    choose = null;
    items = [];
    el('list').innerHTML = '';
    toggleElement(el('panel'), false);
    el('open').setAttribute('aria-expanded', 'false');
    el('file').value = '';
    el('alt').value = '';
    el('search').value = '';
    el('visibility').value = 'private';
    el('message').textContent = '';
    el('busy').disabled = false;
}

async function action(work) {
    if (!choose || el('busy').disabled) return;
    const token = ++request;
    el('busy').disabled = true;
    el('message').textContent = 'Wird geladen …';
    try {
        if (work) await work();
        if (token !== request) return;
        const res = await fetch(root);
        const data = await res.json();
        if (token !== request) return;
        if (!res.ok) throw new Error(data.error);
        items = data;
        render();
        el('message').textContent = '';
    } catch (err) {
        if (token === request) el('message').textContent = err instanceof TypeError ?
            'Keine Verbindung. Bitte erneut versuchen.' : err.message;
    } finally {
        if (token === request) {
            el('busy').disabled = false;
            if (!work) el('search').focus();
        }
    }
}

export function openSiteMedia(onChoose) {
    choose = onChoose;
    toggleElement(el('panel'), true);
    el('open').setAttribute('aria-expanded', 'true');
    el('search').value = '';
    return action();
}

async function mutate(path, method, body, headers = {}) {
    const res = await fetch(root + path, { method, body, headers: { 'X-CSRF-TOKEN': state.csrfToken, ...headers } });
    if (!res.ok) throw new Error((await res.json()).error || 'Das Bild konnte nicht gespeichert werden.');
}

function upload() {
    const file = el('file').files[0];
    const alt = el('alt').value.trim();
    const problem = bannerFileProblem(file);
    if (problem || !alt) {
        el('message').textContent = problem || 'Bitte beschreibe den Bildinhalt.';
        el(problem ? 'file' : 'alt').focus();
        return;
    }
    const token = request + 1;
    return action(async () => {
        await mutate('', 'POST', file, { 'Content-Type': file.type, 'X-Media-Alt': encodeURIComponent(alt),
            'X-Media-Visibility': el('visibility').value, 'X-Media-Kind': el('kind').value });
        if (token !== request) return;
        el('file').value = '';
        el('alt').value = '';
        el('search').value = '';
        el('visibility').value = 'private';
        showToast('Bild hochgeladen.', 'success');
    });
}

async function changeMedia(id, remove) {
    const item = items.find(row => row.id === id);
    if (!item) return;
    const visibility = item.visibility === 'public' ? 'private' : 'public';
    if (remove && !await showConfirmDialog('Bild „' + item.alt + '“ dauerhaft löschen?', 'Löschen')) return;
    if (!remove && visibility === 'public' && !await showConfirmDialog(
        'Jeder mit dem Bildlink kann das Bild und die Vorschau ansehen.', 'Bild freigeben', { danger: false })) return;
    return action(() => remove ? mutate('/' + id, 'DELETE') :
        mutate('/' + id, 'PUT', JSON.stringify({ visibility }), { 'Content-Type': 'application/json' }));
}

registerActions({
    filterSiteMedia: render,
    uploadSiteMedia: upload,
    refreshSiteMedia: () => action(),
    closeSiteMedia: () => { closeSiteMedia(); el('open').focus(); },
    chooseSiteMedia: button => {
        const item = items.find(row => row.id === button.dataset.id);
        if (!item || !choose) return;
        choose(item);
        closeSiteMedia();
        el('open').focus();
    },
    deleteSiteMedia: button => changeMedia(button.dataset.id, true),
    releaseSiteMedia: button => changeMedia(button.dataset.id, false)
});
