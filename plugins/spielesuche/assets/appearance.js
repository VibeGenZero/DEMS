import { mark } from './board.js';
import { icon } from './views.js';

const PAGE_SIZE = 48;
const FAVORITES = ['controller', 'dice-5', 'trophy', 'rocket-takeoff', 'crosshair', 'shield-shaded', 'lightning-charge-fill',
    'bullseye', 'headset', 'joystick', 'box', 'car-front-fill', 'stars', 'fire', 'gem', 'flag', 'globe', 'pc-display',
    'steam', 'discord', 'xbox', 'playstation', 'dpad', 'cpu', 'robot', 'bug', 'puzzle', 'magic', 'heart', 'balloon',
    'compass', 'map', 'backpack', 'tree', 'flower1', 'moon', 'snow', 'hurricane', 'airplane', 'bicycle', 'truck', 'train-front',
    'incognito', 'stopwatch', 'hammer', 'bricks', 'key', 'people'];
const KEYWORDS = {
    rakete: 'rocket', würfel: 'dice', wuerfel: 'dice', spiel: 'controller joystick dice', gamepad: 'controller joystick',
    pokal: 'trophy', auto: 'car', blitz: 'lightning', schild: 'shield', feuer: 'fire', stern: 'star', herz: 'heart',
    ziel: 'bullseye crosshair', fadenkreuz: 'crosshair', hammer: 'hammer', diamant: 'gem diamond', zauber: 'magic',
    kopfhörer: 'headphones headset', gruppe: 'people', person: 'person', uhr: 'clock', pfeil: 'arrow', flagge: 'flag',
    welt: 'globe', bildschirm: 'display monitor', blume: 'flower', baum: 'tree', musik: 'music', kamera: 'camera',
    haus: 'house', schloss: 'lock', sonne: 'sun', mond: 'moon', roboter: 'robot', wasser: 'water', wolke: 'cloud', karte: 'map', käfer: 'bug', flugzeug: 'airplane',
    fahrrad: 'bicycle', rucksack: 'backpack', schlüssel: 'key', schnee: 'snow', zug: 'train', bausteine: 'bricks box'
};

function filterIcons(icons, query) {
    if (!query) return icons;
    const aliases = new Set(Object.entries(KEYWORDS)
        .filter(([word]) => word.startsWith(query))
        .flatMap(([, tags]) => tags.split(' ')));
    return icons.filter(name => name.includes(query) || name.split('-').some(tag => aliases.has(tag)));
}

export function appearanceControls(ui, field, current) {
    const { escapeHtml: esc, applyStyleData } = ui.helpers;
    const get = key => field('icon-' + key);
    let icons, selected, background;
    let page = 0;

    function preview(game = field('edit-game').value.trim()) {
        get('preview').innerHTML = mark(game, { icon: selected, iconColor: background });
        applyStyleData(get('preview'));
        get('game').textContent = game || 'Dein Spiel';
        get('name').textContent = [selected || 'Standardsymbol', background || 'Standardfarbe'].join(' · ');
    }

    function color(hex) {
        background = hex.toUpperCase();
        get('color').value = background || current().colors[0].hex;
        for (const swatch of get('colors').querySelectorAll('[data-color]')) {
            swatch.setAttribute('aria-pressed', String(swatch.dataset.color === background));
        }
        preview();
    }

    function open(preset) {
        selected = preset.icon || '';
        get('picker').hidden = true;
        get('toggle').setAttribute('aria-expanded', 'false');
        get('search').value = '';
        get('colors').innerHTML = current().colors.map(c =>
            `<button type="button" class="sg-swatch" data-click="p:spielesuche:iconColor" data-color="${esc(c.hex)}"
                data-style-background="${esc(c.hex)}" title="${esc(c.name)}" aria-label="${esc(c.name)}"></button>`).join('');
        applyStyleData(get('colors'));
        color(preset.iconColor || '');
    }

    function render() {
        if (!icons) return;
        const query = get('search').value.trim().toLowerCase().replace(/^bi-/, '').replace(/\s+/g, '-');
        const choices = filterIcons(icons, query);
        const start = page * PAGE_SIZE;
        const end = Math.min(start + PAGE_SIZE, choices.length);
        get('count').textContent = choices.length > PAGE_SIZE
            ? `${start + 1}–${end} von ${choices.length.toLocaleString('de-DE')} Symbolen`
            : choices.length ? `${choices.length} Treffer` : 'Keine passenden Symbole.';
        get('prev').disabled = page === 0;
        get('next').disabled = end >= choices.length;
        get('grid').scrollTop = 0;
        get('grid').innerHTML = choices.slice(start, end).map(name =>
            `<button type="button" class="btn btn-ghost" data-click="p:spielesuche:pickIcon" data-icon="${esc(name)}"
                aria-label="${esc(name)}" title="${esc(name)}" aria-pressed="${selected === name}">${icon(name)}</button>`).join('');
    }

    function search() {
        page = 0;
        render();
    }

    async function toggle() {
        const panel = get('picker');
        panel.hidden = !panel.hidden;
        get('toggle').setAttribute('aria-expanded', String(!panel.hidden));
        if (panel.hidden) return;
        get('search').focus();
        if (!icons) {
            get('count').textContent = 'Symbole werden geladen …';
            get('prev').disabled = get('next').disabled = true;
            try {
                const names = await ui.api.get('/icons');
                const available = names.filter(name => /^[a-z0-9-]+$/.test(name));
                icons = [...new Set([...FAVORITES.filter(name => available.includes(name)), ...available])];
            } catch {
                if (!panel.isConnected) return;
                get('count').textContent = 'Symbole konnten nicht geladen werden. Öffne die Auswahl erneut.';
                return;
            }
        }
        if (panel.isConnected && !panel.hidden) search();
    }

    function choose(name) {
        selected = name;
        preview();
        get('picker').hidden = true;
        get('toggle').setAttribute('aria-expanded', 'false');
        get('toggle').focus();
    }

    function reset() {
        selected = '';
        color('');
        if (!get('picker').hidden) render();
    }

    return { open, preview, color, toggle, choose, search, reset,
        move(step) { page += step; render(); },
        collect: () => ({ icon: selected, iconColor: background }) };
}
