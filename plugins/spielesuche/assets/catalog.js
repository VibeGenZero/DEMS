// The shared catalog has its own draft. Board polling only updates the list.
import { DURATIONS, icon, kit } from './views.js';
import { mark } from './board.js';

export function catalogControls(ui, field, view, current) {
    const { escapeHtml: esc, showConfirmDialog, showToast } = ui.helpers;
    const { button } = kit(esc);
    const durations = new Map(DURATIONS);
    const edit = key => field('edit-' + key);
    let original = null;
    let fromDraft = false;

    function list() {
        const presets = current()?.presets;
        if (!presets) return;
        const term = field('catalog-search').value.trim().toLowerCase();
        const matches = presets.filter(p => [p.game, p.platform].join(' ').toLowerCase().includes(term));
        field('catalog-count').textContent = term ? matches.length + ' von ' + presets.length : presets.length + ' / 50';
        const rows = matches.map(p => `<div class="sg-person">
            ${mark(p.game)}
            <div class="sg-preset-info">
                <span class="sg-person-name"><strong>${esc(p.game)}</strong><small>${esc(p.platform)}</small></span>
                <span class="sg-muted">${icon('people')} ${esc(String(p.size))} Plätze</span>
                <span class="sg-muted">${icon('clock')} ${durations.get(p.duration)}</span>
            </div>
            ${button('editPreset', icon('pencil') + ' Bearbeiten', p.game, 'secondary', ` aria-label="${esc(p.game)} bearbeiten"`)}
        </div>`).join('');
        const html = rows || (presets.length ? '<p>Keine passenden Spielvorlagen.</p>' : '<p>Noch keine Spielvorlagen. Lege die erste Vorlage an.</p>');
        const container = field('catalog-list');
        if (container.previousHtml !== html) {
            container.innerHTML = html;
            container.previousHtml = html;
        }
    }

    function addOption(option) {
        const fields = edit('options');
        if (fields.children.length >= 3) return;
        fields.insertAdjacentHTML('beforeend', `<div class="sg-option">
            <label>Feldname<input class="form-control" maxlength="40" placeholder="Modus" required></label>
            <label>Werte<input class="form-control" placeholder="Solo, Duo, Team" required></label>
            ${button('removeOption', icon('trash'), '', 'ghost', ' aria-label="Auswahlfeld entfernen"')}
        </div>`);
        const [name, values] = fields.lastElementChild.querySelectorAll('input');
        name.value = option?.name || '';
        values.value = option?.choices.join(', ') || '';
        field('add-option').hidden = fields.children.length >= 3;
        if (!option) name.focus();
    }

    function checkShop() {
        const input = edit('shop');
        const link = input.value.trim();
        const hosts = current()?.shopHosts;
        const url = URL.canParse(link) ? new URL(link) : null;
        let message = '';
        if (link && (url?.protocol !== 'https:' || url.username || url.password)) {
            message = 'Gib einen HTTPS-Link zu einem Spieleshop ein oder lass das Feld leer.';
        } else if (link && hosts && !hosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) {
            message = 'Dieser Shop wird nicht unterstützt. Nutze zum Beispiel Steam, GOG oder Epic Games oder lass das Feld leer.';
        }
        input.classList.toggle('is-invalid', !!message);
        input.setAttribute('aria-invalid', String(!!message));
        field('shop-error').textContent = message;
        field('shop-error').hidden = !message;
        return !message;
    }

    function open(preset, draft) {
        original = preset || null;
        fromDraft = !!draft;
        const values = preset || draft || { size: 4, duration: '3h' };
        field('editor-heading').textContent = original ? 'Spielvorlage bearbeiten' : 'Neue Spielvorlage';
        field('delete-preset').hidden = !original;
        for (const key of ['game', 'platform', 'size', 'duration', 'shop', 'note']) edit(key).value = values[key] ?? '';
        checkShop();
        edit('voice').checked = values.voice !== false;
        edit('options').replaceChildren();
        field('add-option').hidden = false;
        for (const option of values.options || []) addOption(option);
        view('editor');
        edit('game').focus({ preventScroll: true });
    }

    function local(action, id, el, create) {
        switch (action) {
            case 'openCatalog': view('catalog'); break;
            case 'backAdmin': view('admin'); break;
            case 'newPreset': open(); break;
            case 'editPreset': open(current().presets.find(p => p.game === id)); break;
            case 'fromDraft': open(null, create.draftPreset()); break;
            case 'cancelPreset': view(fromDraft ? 'create' : 'catalog'); break;
            case 'addOption': addOption(); break;
            case 'removeOption':
                el.closest('.sg-option').remove();
                field('add-option').hidden = false;
                field('add-option').focus();
                break;
            default: return false;
        }
        return true;
    }

    async function save(action, refresh) {
        const body = { action, original };
        if (action === 'presetDelete') {
            if (!original || !(await showConfirmDialog(`Spielvorlage „${original.game}“ für alle Mitglieder löschen?`, 'Löschen', { danger: true }))) return;
            body.game = original.game;
        } else {
            if (!checkShop()) return edit('shop').focus();
            for (const input of field('editor').querySelectorAll('input')) if (!input.reportValidity()) return;
            for (const key of ['game', 'platform', 'duration', 'shop', 'note']) body[key] = edit(key).value;
            body.size = Number(edit('size').value);
            body.voice = edit('voice').checked;
            body.options = [...edit('options').children].map(row => {
                const [name, values] = row.querySelectorAll('input');
                return { name: name.value, choices: values.value.split(',') };
            });
        }
        showToast(await ui.api.post('/play', body), 'success');
        if (!field('editor')) return;
        const search = field('catalog-search');
        if (action === 'presetSave' && ![body.game, body.platform].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())) {
            search.value = '';
        }
        view('catalog');
        await refresh();
        if (action === 'presetSave' && field('catalog') && !field('catalog').hidden) {
            const name = body.game.trim().replace(/\s+/g, ' ');
            const saved = [...field('catalog-list').querySelectorAll('button')].find(el => el.dataset.id === name);
            saved?.focus();
        }
    }
    return { list, local, save, checkShop };
}
