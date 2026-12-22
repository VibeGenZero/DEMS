// The shared catalog has its own draft. Board polling only updates the list.
import { DURATIONS, icon, kit, presetInput } from './views.js';
import { mark } from './board.js';
import { appearanceControls } from './appearance.js';

export function catalogControls(ui, field, view, current) {
    const { escapeHtml: esc, showConfirmDialog, showToast } = ui.helpers;
    const { button } = kit(esc);
    const appearance = appearanceControls(ui, field, current);
    const durations = new Map(DURATIONS);
    const edit = key => field('edit-' + key);
    let original = null;
    let fromDraft = false;
    let submitted = false;
    let optionId = 0;
    const clean = value => value.trim().replace(/\s+/g, ' ');

    function list() {
        const presets = current()?.presets;
        if (!presets) return;
        const term = field('catalog-search').value.trim().toLowerCase();
        const matches = presets.filter(p => [p.game, p.platform].join(' ').toLowerCase().includes(term));
        field('catalog-count').textContent = term ? matches.length + ' von ' + presets.length : presets.length + ' / 50';
        const rows = matches.map(p => `<div class="sg-person">
            ${mark(p.game, p)}
            <div class="sg-preset-info">
                <span class="sg-person-name"><strong>${esc(p.game)}</strong><small>${esc(p.platform)}</small></span>
                <span class="sg-muted">${icon('people')} ${esc(String(p.size))} Plätze</span>
                <span class="sg-muted">${icon('clock')} ${durations.get(p.duration)}</span>
            </div>
            ${button('editPreset', icon('pencil') + ' <span>Bearbeiten</span>', p.game, 'secondary', ` aria-label="${esc(p.game)} bearbeiten"`)}
        </div>`).join('');
        const html = rows || (presets.length ? '<p>Keine passenden Spielvorlagen.</p>' : '<p>Noch keine Spielvorlagen. Lege die erste Vorlage an.</p>');
        const container = field('catalog-list');
        if (container.previousHtml !== html) {
            container.innerHTML = html;
            container.previousHtml = html;
            ui.helpers.applyStyleData(container);
        }
    }

    function addOption(option) {
        const fields = edit('options');
        if (fields.children.length >= 3) return;
        const id = ++optionId;
        fields.insertAdjacentHTML('beforeend', `<div class="sg-option">
            ${presetInput('name-' + id, 'Feldname', 'maxlength="40" placeholder="Modus" required')}
            ${presetInput('values-' + id, 'Werte', 'placeholder="Solo, Duo, Team" required')}
            ${button('removeOption', icon('trash'), '', 'ghost', ' aria-label="Auswahlfeld entfernen"')}
        </div>`);
        const [name, values] = fields.lastElementChild.querySelectorAll('input');
        name.value = option?.name || '';
        values.value = option?.choices.join(', ') || '';
        field('add-option').hidden = fields.children.length >= 3;
        if (!option) name.focus();
    }

    function shopError() {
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
        return message;
    }

    function choicesError(values) {
        if (values.length === 1 && !values[0]) return 'Gib mindestens einen Wert ein, zum Beispiel „Koop“.';
        if (values.length > 25) return 'Trage höchstens 25 Werte ein.';
        if (values.some(v => !v)) return 'Ein Wert ist leer. Trage einen Wert ein oder entferne das überzählige Komma.';
        if (values.some(v => v.length > 50)) return 'Kürze jeden Wert auf höchstens 50 Zeichen.';
        if (new Set(values).size !== values.length) return 'Ein Wert kommt mehrfach vor. Entferne die Wiederholung.';
        return '';
    }

    function checkPreset() {
        let first = null;
        function report(input, message) {
            const error = document.getElementById(input.id + '-error');
            if (message) first ||= input;
            if (error.textContent === message) return;
            input.classList.toggle('is-invalid', !!message);
            input.setAttribute('aria-invalid', String(!!message));
            error.textContent = message;
            error.hidden = !message;
        }
        const game = clean(edit('game').value);
        appearance.preview(game);
        const duplicate = current().presets.some(p => p.game !== original?.game && p.game.toLowerCase() === game.toLowerCase());
        report(edit('game'), !submitted ? '' : !game ? 'Gib einen Spielnamen ein.' :
            duplicate ? 'Für dieses Spiel gibt es bereits eine Vorlage. Wähle einen anderen Namen oder bearbeite die vorhandene Vorlage.' : '');
        report(edit('size'), submitted && !edit('size').validity.valid ? 'Gib eine ganze Zahl von 2 bis 50 ein.' : '');
        report(edit('shop'), shopError());
        if (submitted) {
            const names = new Set();
            for (const row of edit('options').children) {
                const [name, values] = row.querySelectorAll('input');
                const key = clean(name.value).toLowerCase();
                report(name, !key ? 'Benenne das Feld, zum Beispiel „Modus“, oder entferne es.' :
                    names.has(key) ? 'Dieser Feldname ist bereits vergeben. Wähle einen anderen Namen.' : '');
                names.add(key);
                report(values, choicesError(values.value.split(',').map(clean)));
            }
        }
        return first;
    }

    function requestError(message = '') {
        const error = field('editor-error');
        error.textContent = message;
        error.hidden = !message;
        if (message) error.focus();
    }

    function open(preset, draft) {
        original = preset || null;
        fromDraft = !!draft;
        field('back-editor').textContent = fromDraft ? 'Zurück zum Rundenentwurf' : 'Zurück zu den Vorlagen';
        const values = preset || draft || { size: 4, duration: '3h' };
        field('editor-heading').textContent = original ? 'Spielvorlage bearbeiten' : 'Neue Spielvorlage';
        field('delete-preset').hidden = !original;
        for (const key of ['game', 'platform', 'size', 'duration', 'shop', 'note', 'language', 'style', 'coverId', 'bannerId']) edit(key).value = values[key] ?? '';
        submitted = false;
        appearance.open(values);
        requestError();
        checkPreset();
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
            case 'backPreset':
            case 'cancelPreset': view(fromDraft ? 'create' : 'catalog'); break;
            case 'addOption': addOption(); break;
            case 'removeOption':
                el.closest('.sg-option').remove();
                checkPreset();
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
            submitted = true;
            const invalid = checkPreset();
            if (invalid) return invalid.focus();
            for (const key of ['game', 'platform', 'duration', 'shop', 'note', 'language', 'style', 'coverId', 'bannerId']) body[key] = edit(key).value;
            Object.assign(body, appearance.collect());
            body.size = Number(edit('size').value);
            body.voice = edit('voice').checked;
            body.options = [...edit('options').children].map(row => {
                const [name, values] = row.querySelectorAll('input');
                return { name: name.value, choices: values.value.split(',') };
            });
        }
        requestError();
        try {
            showToast(await ui.api.post('/play', body), 'success');
        } catch (error) {
            if (!field('editor')) return;
            const operation = action === 'presetDelete' ? 'Löschen' : 'Speichern';
            const reason = error instanceof TypeError
                ? 'Prüfe deine Verbindung und versuche es erneut.'
                : error.message || 'Bitte versuche es erneut.';
            requestError(`${operation} fehlgeschlagen. ${reason}`);
            return;
        }
        if (!field('editor')) return;
        const search = field('catalog-search');
        if (action === 'presetSave' && ![body.game, body.platform].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())) {
            search.value = '';
        }
        view('catalog');
        await refresh();
        if (action === 'presetSave' && field('catalog') && !field('catalog').hidden) {
            const name = clean(body.game);
            const saved = [...field('catalog-list').querySelectorAll('button')].find(el => el.dataset.id === name);
            saved?.focus();
        }
    }
    return { list, local, save, checkPreset, appearance };
}
