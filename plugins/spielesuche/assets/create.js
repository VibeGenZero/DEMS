// New round form: quick start from the catalog, templates and scheduling.
import { icon, kit } from './views.js';
import { mark } from './board.js';

export function createControls(ui, field, page, current) {
    const { escapeHtml: esc } = ui.helpers;
    const { button, option } = kit(esc);
    const value = (key) => field(key).value;
    let expanded = false;

    function plan() {
        const planned = field('plan').checked;
        field('schedule').hidden = !planned;
        field('weekly-options').hidden = !planned || !field('weekly').checked;
        page().querySelector('[data-action=create]').textContent = planned ? 'Runde planen' : 'Runde starten';
    }
    function quick() {
        const data = current();
        if (!data) return;
        const term = value('quick-search').trim().toLowerCase();
        const matches = data.presets.filter((g) => g.game.toLowerCase().includes(term));
        const games = matches.slice(0, expanded || term ? undefined : 5);
        const html = games.map((g) => `<button type="button" data-click="p:spielesuche:quick" data-index="${data.presets.indexOf(g)}">
            ${mark(g.game, g)}<span>${esc(g.game)}<small>${g.size} Plätze</small></span>${icon('chevron-right')}</button>`).join('') ||
            '<p>Kein Treffer. Du kannst dein Spiel selbst eintragen.</p>';
        const shortcuts = field('quick');
        if (shortcuts.previousHtml !== html) {
            shortcuts.innerHTML = html;
            shortcuts.previousHtml = html;
            ui.helpers.applyStyleData(shortcuts);
        }
        const more = page().querySelector('[data-action=more]');
        more.hidden = !!term || data.presets.length <= 5;
        more.setAttribute('aria-expanded', String(expanded));
        more.textContent = expanded ? 'Weniger anzeigen' : 'Alle ' + data.presets.length + ' Spiele anzeigen';
        field('quick').closest('.sg-shortcuts').hidden = !data.presets.length;
    }
    function toggleMore() {
        expanded = !expanded;
        quick();
        if (!expanded) field('quick').scrollIntoView({ block: 'center' });
    }
    function load(t) {
        const data = current();
        if (!t || !data) return;
        for (const key of ['game', 'size', 'note', 'platform', 'shop', 'duration', 'language', 'style', 'coverId', 'bannerId']) {
            field(key).value = t[key] || (key === 'duration' ? '3h' : key === 'size' ? 4 : '');
        }
        field('voice').checked = data.rooms && t.voice !== false;
        field('extra').open = false;
        field('extra-status').textContent = t.note || t.shop ? '· vorausgefüllt' : '';
        field('preset').value = data.presets.includes(t) ? String(data.presets.indexOf(t)) : '';
        field('plan').checked = false;
        field('weekly').checked = false;
        field('weeks').value = '4';
        plan();
        field('start').value = '';
        field('choices').innerHTML = (t.options || []).map((o) => `<label>${esc(o.name)}<select class="form-select"><option value="">Offen</option>
            ${o.choices.map((c) => option(o.name + ': ' + c, c)).join('')}</select></label>`).join('');
        field('title').value = t.title || '';
    }
    function gameFields() {
        return {
            game: value('game'),
            size: Number(value('size')),
            platform: value('platform'),
            language: value('language'),
            style: value('style'),
            coverId: value('coverId'),
            bannerId: value('bannerId'),
            duration: value('duration'),
            shop: value('shop'),
            note: value('note'),
            voice: field('voice').checked
        };
    }
    function draftPreset() {
        const preset = current().presets[value('preset')];
        const fields = gameFields();
        if (field('voice').disabled) fields.voice = preset?.voice !== false;
        return { ...fields, options: preset?.options || [], icon: preset?.icon, iconColor: preset?.iconColor };
    }
    function round() {
        const choices = [...field('choices').querySelectorAll('select')].map((e) => e.value).filter(Boolean);
        const fields = gameFields();
        const weekly = field('plan').checked && field('weekly').checked;
        return {
            ...fields,
            note: [fields.note, ...choices].filter(Boolean).join(' · '),
            invite: field('invite').checked,
            title: value('title'),
            start: !weekly && field('plan').checked && value('start') ? new Date(value('start')).toISOString() : '',
            ...(weekly ? { series: { count: Number(value('weeks')), zone: value('series-zone').trim(), localStart: value('start') } } : {})
        };
    }
    function refresh(data, initial) {
        const artwork = data.images || [];
        for (const prefix of ['', 'edit-']) {
            const panel = field(prefix + 'artwork');
            if (!panel) continue;
            panel.hidden = !artwork.length;
            for (const key of ['coverId', 'bannerId']) {
                const select = field(prefix + key);
                const before = select.value;
                const html = option('', 'Kein Bild') + artwork.map(image => option(image.id, image.alt)).join('');
                if (select.innerHTML !== html) {
                    select.innerHTML = html;
                    select.value = before || '';
                }
            }
        }
        if (initial) {
            field('voice').checked = data.rooms;
            field('voice').disabled = !data.rooms;
            field('voice-option').hidden = !data.rooms;
        }
        quick();
        page().querySelector('[data-action=template]').hidden = !data.template;
        const previous = value('preset') ? field('preset').selectedOptions[0]?.textContent : null;
        field('preset').innerHTML = option('', 'Spiel auswählen') + data.presets.map((p, i) => option(i, p.game)).join('');
        const index = data.presets.findIndex((g) => g.game === previous);
        field('preset').value = index < 0 ? '' : String(index);
        field('no-templates').hidden = data.templates.length > 0;
        field('templates').innerHTML = data.templates.map((t) => `<div class="sg-stack"><strong>${esc(t.title)} · ${esc(t.game)}</strong>
            <div class="sg-actions">${button('load', 'Übernehmen', t.title)}${button('launch', 'Starten', t.title)}${button('forget', 'Löschen', t.title, 'ghost')}</div></div>`).join('');
    }
    function reset() {
        load({ size: 4, duration: '3h' });
        field('invite').checked = false;
    }
    return { plan, quick, toggleMore, load, round, draftPreset, refresh, reset, start: () => { expanded = false; } };
}
