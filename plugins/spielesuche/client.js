import { layout, kit, icon } from './assets/views.js';
import { gameCard, ratingCard, manageDialog } from './assets/board.js';
import { createControls } from './assets/create.js';
import { profileControls } from './assets/profile.js';
import { catalogControls } from './assets/catalog.js';
import { adminControls } from './assets/admin.js';

const SCOPES = {
    all: () => true,
    active: (g, now) => Date.parse(g.start) <= now,
    planned: (g, now) => Date.parse(g.start) > now,
    mine: (g, now, user) => g.players.some((p) => p.userId === user.id),
    free: (g) => g.players.length < g.size
};
const LENGTHS = { extend10: '10m', extend30: '30m', extend: '1h' };
const DIALOG = ['extend10', 'extend30', 'extend', 'spotlight', 'voice', 'endVoice', 'kick'];

export function register(ui) {
    const { escapeHtml: esc, showToast, showConfirmDialog, emptyState } = ui.helpers;
    const field = (key) => document.getElementById('sg-' + key);
    const tools = kit(esc);
    let page, data, busy, timer;
    let request = 0;
    let presetsByName = new Map();
    let scope = 'all';
    let managing = null;
    let confirming = false;
    const opened = new Set();
    const profile = profileControls(ui, field);
    const admin = adminControls(ui, field);
    const catalog = ui.user.isAdmin ? catalogControls(ui, field, view, () => data) : null;
    const create = createControls(ui, field, () => page, () => data);
    const value = (key) => field(key).value;

    function view(key, focus = true) {
        const panel = field(key);
        if (!panel?.classList.contains('sg-panel')) return;
        for (const section of page.querySelectorAll('.sg-panel')) section.hidden = section !== panel;
        const tab = ['catalog', 'editor'].includes(key) ? 'admin' : key;
        for (const link of page.querySelectorAll('[data-view]')) {
            const active = link.dataset.view === tab;
            link.classList.toggle('active', active);
            if (active) link.setAttribute('aria-current', 'page');
            else link.removeAttribute('aria-current');
        }
        field('new').hidden = key === 'create';
        if (focus) {
            panel.focus({ preventScroll: true });
            if (page.getBoundingClientRect().top < field('nav').offsetHeight) page.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
    }
    function selectScope(key) {
        scope = key;
        for (const el of page.querySelectorAll('[data-scope]')) el.setAttribute('aria-pressed', String(el.dataset.scope === key));
        filter();
    }
    function section(games, planned, now) {
        if (!games.length) return '';
        const key = planned ? 'planned' : 'active';
        const options = { user: ui.user, helpers: ui.helpers, now };
        return `<section class="sg-stack sg-${key}" aria-labelledby="sg-${key}-title">
            <h4 id="sg-${key}-title" class="sg-section-title">${icon(planned ? 'calendar-event' : 'broadcast')}
                ${planned ? 'Geplante Runden' : 'Aktive Runden'} <span>${games.length}</span></h4>
            <div class="sg-grid">${games.map((g) => gameCard(g, { ...options, preset: presetsByName.get(g.game.toLowerCase()), open: opened.has(g.id) })).join('')}</div>
        </section>`;
    }
    function filter() {
        if (!data || !page) return;
        const term = value('filter').trim().toLowerCase();
        const now = Date.now();
        const matches = data.games.filter((g) => [g.game, g.platform, g.subtitle].join(' ').toLowerCase().includes(term));
        for (const el of page.querySelectorAll('[data-scope]')) {
            el.querySelector('span').textContent = matches.filter((g) => SCOPES[el.dataset.scope](g, now, ui.user)).length;
        }
        const games = matches.filter((g) => SCOPES[scope](g, now, ui.user));
        const filtered = term || scope !== 'all';
        const empty = emptyState(filtered
            ? { icon: 'search', title: 'Keine passenden Runden', text: 'Versuche es mit einem anderen Spiel oder einer anderen Plattform.', action: tools.button('clear', 'Filter zurücksetzen') }
            : { icon: 'controller', title: 'Noch keine Runden', text: 'Starte selbst eine Runde oder lass dich benachrichtigen, wenn jemand dein Spiel sucht.', action: tools.button('alarm', icon('bell') + ' Spielalarm einrichten') });
        const html = section(games.filter((g) => SCOPES.active(g, now)), false, now) + section(games.filter((g) => SCOPES.planned(g, now)), true, now) || empty;
        const list = field('games');
        if (list.previousHtml !== html) {
            list.innerHTML = html;
            list.previousHtml = html;
            ui.helpers.applyStyleData(list);
        }
        const open = data.history.filter((h) => h.players.some((p) => p.vote === null || p.vote === undefined));
        field('ratings').innerHTML = open.map((h) => ratingCard(h, { helpers: ui.helpers, now })).join('');
    }
    function renderDialog() {
        const dialog = field('manage');
        if (!managing || !dialog) return;
        const game = data?.games.find((g) => g.id === managing);
        if (!game) return dialog.close();
        field('manage-body').innerHTML = manageDialog(game, {
            user: ui.user, helpers: ui.helpers, now: Date.now(), rooms: data.rooms, spotlightReadyAt: data.spotlightReadyAt, confirming
        });
    }
    function openDialog(id) {
        managing = id;
        confirming = false;
        renderDialog();
        if (!field('manage').open) field('manage').showModal();
    }
    async function refresh(initial = false) {
        const current = ++request;
        const result = await ui.api.get('/board');
        if (!page || current !== request) return;
        data = result;
        presetsByName = new Map(data.presets.map(p => [p.game.toLowerCase(), p]));
        create.refresh(data, initial);
        profile.refresh(data, initial);
        if (ui.user.isAdmin) admin.refresh(data);
        catalog?.list();
        filter();
        renderDialog();
    }
    // Actions that only change the page, no request.
    function local(action, id, el) {
        if (action === 'details') {
            if (opened.has(id)) opened.delete(id);
            else opened.add(id);
            const article = el.closest('article');
            article.querySelector('.sg-tools').hidden = !opened.has(id);
            el.setAttribute('aria-expanded', String(opened.has(id)));
            return true;
        }
        if (action === 'manage') {
            openDialog(id);
            return true;
        }
        if (action === 'closeDialog') {
            field('manage').close();
            return true;
        }
        if (action === 'close' || action === 'cancelClose') {
            confirming = action === 'close';
            renderDialog();
            return true;
        }
        if (catalog?.local(action, id, el, create)) return true;
        if (action === 'clear') {
            field('filter').value = '';
            selectScope('all');
            return true;
        }
        if (action === 'back') {
            view('board');
            return true;
        }
        if (action === 'alarm') {
            view('profile');
            field('watch').focus();
            return true;
        }
        if (action === 'more') {
            create.toggleMore();
            return true;
        }
        if (action === 'template' || action === 'load') {
            create.load(action === 'template' ? data.template : data.templates.find((t) => t.title === id));
            field('game').focus();
            return true;
        }
        return false;
    }
    // Admin requests with their own routes.
    async function moderate(action, id) {
        if (action === 'statistics') return admin.statistics(value('days'));
        if (action === 'export' || action === 'erase') {
            const target = admin.target();
            if (!target) return;
            const result = await ui.api.post('/' + action, { target }, { password: true });
            if (!result) return;
            if (action === 'erase') return showToast(result, 'success');
            const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = 'spielersuche.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            return;
        }
        const target = action === 'manualBan' ? admin.target() : id;
        if (!target) return;
        if (action === 'ban' || action === 'manualBan') {
            field('manage').close();
            if (!(await showConfirmDialog('Dieses Mitglied für die Spielersuche sperren? Seine Runden werden beendet.', 'Sperren', { danger: true }))) return;
        }
        await ui.api.post('/ban', { target, remove: action === 'unlock', reason: value('reason') });
        showToast(action === 'unlock' ? 'Sperre aufgehoben.' : 'Mitglied gesperrt.', 'success');
        await refresh();
    }
    async function play(el) {
        if (busy || !data) return;
        const { action, id } = el.dataset;
        if (local(action, id, el)) return;
        busy = true;
        try {
            if (action === 'presetSave' || action === 'presetDelete') return await catalog?.save(action, refresh);
            if (['statistics', 'export', 'erase', 'ban', 'unlock', 'manualBan'].includes(action)) return await moderate(action, id);
            if (action === 'create' && field('plan').checked && !value('start')) {
                field('start').focus();
                return showToast('Bitte wähle eine Startzeit.', 'warning');
            }
            if (action === 'report' && !(await showConfirmDialog('Diese Runde der Moderation melden?', 'Melden', { danger: false }))) return;
            if (action !== 'refresh') {
                let body = { action, id };
                if (['create', 'save'].includes(action)) Object.assign(body, create.round());
                if (action === 'launch' || action === 'forget') body.title = id;
                if (action === 'saveProfile') body = profile.collect();
                if (action === 'feedback') Object.assign(body, { kind: value('kind'), reason: value('feedback') });
                if (['up', 'down', 'kick'].includes(action)) [body.id, body.target] = id.split(':');
                if (LENGTHS[action]) Object.assign(body, { action: 'extend', duration: LENGTHS[action] });
                if (action === 'confirmClose') body.action = 'close';
                showToast(await ui.api.post('/play', body), 'success');
                if (action === 'saveProfile') profile.saved();
                if (action === 'confirmClose') field('manage').close();
                if (['create', 'launch'].includes(action) && page) {
                    field('filter').value = '';
                    if (action === 'create') create.reset();
                    selectScope('all');
                    view('board');
                }
            }
            await refresh();
            if (DIALOG.includes(action)) renderDialog();
        } catch (e) {
            showToast(e.message, 'danger');
        } finally {
            busy = false;
        }
    }
    ui.actions.register({
        play,
        pick: profile.pick,
        find: profile.find,
        swatch: profile.swatch,
        customColor: profile.customColor,
        dirty: profile.markDirty,
        findMember: admin.findMember,
        chooseMember: admin.chooseMember,
        searchGames: create.quick,
        searchCatalog: () => catalog?.list(),
        checkPreset: () => catalog?.checkPreset(),
        toggleIcons: () => catalog?.appearance.toggle(),
        searchIcons: () => catalog?.appearance.search(),
        iconPage: el => catalog?.appearance.move(Number(el.dataset.step)),
        pickIcon: el => catalog?.appearance.choose(el.dataset.icon),
        iconColor: el => catalog?.appearance.color(el.dataset.color || el.value),
        resetAppearance: () => catalog?.appearance.reset(),
        filter,
        plan: create.plan,
        view: (el) => view(el.dataset.view),
        scope: (el) => selectScope(el.dataset.scope),
        preset: (el) => create.load(el.value ? data?.presets[el.value] : { size: 4, duration: '3h' }),
        quick: (el) => {
            create.load(data.presets[el.dataset.index]);
            view('create');
            field('game').focus();
        }
    });
    ui.addPage({
        title: 'Spielersuche',
        access: 'member',
        tab: { label: 'Spielersuche', icon: 'bi-controller' },
        render(container) {
            container.innerHTML = layout({ ...tools, admin: ui.user.isAdmin });
            page = field('page');
            create.start();
            scope = 'all';
            opened.clear();
            field('manage').addEventListener('close', () => {
                managing = null;
                confirming = false;
            });
            view('board', false);
            field('duration').value = '3h';
            clearInterval(timer);
            timer = setInterval(() => {
                if (!busy) refresh().catch((e) => showToast(e.message, 'danger'));
            }, 30000);
            return refresh(true).catch((e) => showToast(e.message, 'danger'));
        },
        leave() {
            clearInterval(timer);
            profile.stop();
            admin.stop();
            page = null;
            data = null;
            managing = null;
            request++;
        }
    });
}
