import { layout, icon } from './assets/views.js';

import { profileControls } from './assets/profile.js';

const symbols = new Map([
    ['Apex Legends', ['crosshair', 'gold']],
    ['Minecraft', ['box', 'green']],
    ['Fortnite', ['lightning-charge-fill', 'blue']],
    ['League of Legends', ['shield-shaded', 'gold']],
    ['Valorant', ['bullseye', 'red']],
    ['Counter-Strike 2', ['crosshair', '']],
    ['Rocket League', ['car-front-fill', 'blue']],
    ['Stardew Valley', ['flower1', 'green']],
    ['Among Us', ['rocket-takeoff', 'red']]
]);
function mark(name) {
    const [symbol, tone] = symbols.get(name) || ['controller', ''];
    return `<span class="sg-mark sg-${tone}">${icon(symbol)}</span>`;
}

export function register(ui) {
    const { escapeHtml: esc, showToast } = ui.helpers;
    const field = (key) => document.getElementById('sg-' + key);
    const profile = profileControls(ui, field);
    const value = (key) => field(key).value;
    const button = (action, label, id = '', color = 'outline-secondary') =>
        `<button type="button" class="btn btn-${color}" data-click="p:spielesuche:play" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
    const option = (v, label) => `<option value="${esc(String(v))}">${esc(label)}</option>`;
    const input = (key, label, attrs = '') =>
        `<label class="flex-grow-1">${label}<input class="form-control" id="sg-${key}" ${attrs}></label>`;
    const check = (key, label) => `<label><input id="sg-${key}" type="checkbox"> ${label}</label>`;
    const date = (v) => new Date(v).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
    let page,
        data,
        busy,
        timer,
        request = 0;

    let scope = 'all',
        expanded = false;
    function view(key, focus = true) {
        const panel = field(key);
        if (!panel?.classList.contains('sg-panel')) return;
        for (const section of page.querySelectorAll('.sg-panel')) section.hidden = section !== panel;
        for (const link of page.querySelectorAll('[data-view]')) {
            const active = link.dataset.view === key;
            link.classList.toggle('active', active);
            if (active) link.setAttribute('aria-current', 'page');
            else link.removeAttribute('aria-current');
        }
        field('new').hidden = key === 'create';
        if (focus) {
            panel.focus({ preventScroll: true });
            if (page.getBoundingClientRect().top < field('nav').offsetHeight)
                page.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
    }

    function plan() {
        const planned = field('plan').checked;
        field('schedule').hidden = !planned;
        page.querySelector('[data-action=create]').textContent = planned ? 'Runde planen' : 'Runde starten';
    }
    function quick() {
        if (!data) return;
        const term = value('quick-search').trim().toLowerCase();
        const matches = data.presets.filter(g => g.game.toLowerCase().includes(term));
        const games = matches.slice(0, expanded || term ? undefined : 5);
        const html = games
            .map(
                (g) => `<button type="button" data-click="p:spielesuche:quick" data-index="${data.presets.indexOf(g)}">
            ${mark(g.game)}<span>${esc(g.game)}<small>${g.size} Plätze</small></span>${icon('chevron-right')}</button>`
            )
            .join('') || '<p>Kein Treffer. Du kannst dein Spiel selbst eintragen.</p>';
        if (field('quick').innerHTML !== html) field('quick').innerHTML = html;
        const more = page.querySelector('[data-action=more]');
        more.hidden = !!term || data.presets.length <= 5;
        more.setAttribute('aria-expanded', String(expanded));
        more.textContent = expanded ? 'Weniger anzeigen' : 'Alle ' + data.presets.length + ' Spiele anzeigen';
        field('quick').closest('.sg-shortcuts').hidden = !data.presets.length;
    }
    function selectScope(key) {
        scope = key;
        for (const el of page.querySelectorAll('[data-scope]'))
            el.setAttribute('aria-pressed', String(el.dataset.scope === key));
        filter();
    }

    function ratings(players, id) {
        return players
            .filter((p) => p.userId !== ui.user.id)
            .map(
                (p) => `<div class="d-flex gap-2 align-items-center">
            ${esc(p.name)} ${button('up', '+1', id + ':' + p.userId)}${button('down', '−1', id + ':' + p.userId)}</div>`
            )
            .join('');
    }
    function spotlightControl(g) {
        if (g.spotlight) return '';
        if (data.spotlightReadyAt)
            return `<span class="sg-muted">${icon('clock')} Spotlight wieder verfügbar am ${date(data.spotlightReadyAt)} Uhr</span>`;
        return button('spotlight', 'Spotlight · 1 Std.', g.id, 'outline-primary');
    }
    function card(g, planned) {
        const host = g.host === ui.user.id;
        const joined = g.players.some((p) => p.userId === ui.user.id);
        const lead = g.players.find((p) => p.userId === g.host);
        const controls = host
            ? button('extend10', '+10 Min.', g.id) + button('extend30', '+30 Min.', g.id) +
              button('extend', '+1 Stunde', g.id) +
              spotlightControl(g) +
              (data.rooms
                  ? g.voice === false
                      ? button('voice', 'Sprachraum öffnen', g.id)
                      : button('endVoice', 'Sprachraum schließen', g.id)
                  : '')
            : joined
              ? button('leave', planned ? 'Abmelden' : 'Verlassen', g.id)
              : g.players.length >= g.size
                ? ''
                : button('join', planned ? 'Voranmelden' : 'Beitreten', g.id, 'primary');
        const full = g.players.length >= g.size;
        const when = planned ? g.start : g.end;
        const target = new Date(when);
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const day = target.toDateString() === new Date().toDateString() ? (planned ? 'Heute · ' : '')
            : target.toDateString() === tomorrow.toDateString() ? 'Morgen · '
            : target.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' · ';
        const time = (planned ? '' : 'Läuft bis ') + day + target.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
        const adminControls = host || ui.user.isAdmin;
        const manage = adminControls
            ? g.players
                  .map(
                      (p) =>
                          '<div class="sg-actions">' +
                          esc(p.name) +
                          (p.userId !== g.host ? button('kick', 'Entfernen', g.id + ':' + p.userId) : '') +
                          (ui.user.isAdmin && p.userId !== ui.user.id
                              ? button('ban', 'Sperren', p.userId, 'outline-danger')
                              : '') +
                          '</div>'
                  )
                  .join('')
            : '';
        return `<article class="card sg-box sg-game ${g.spotlight ? 'sg-spotlight' : ''}" data-game="${esc(g.id)}">
          <div class="sg-heading">
            <div class="sg-name">${mark(g.game)}<div><h5>${esc(g.game)}</h5><span class="sg-muted">${esc(g.platform || 'Alle Plattformen')}</span></div></div>
            ${g.spotlight ? '<span class="chip chip-sm chip-warning">' + icon('star-fill') + ' Spotlight</span>'
                : joined && !host ? '<span class="chip chip-sm chip-success">Dabei</span>' : ''}
          </div>
          <div class="sg-meta">${icon(planned ? 'calendar-event' : 'clock')} ${time} · ${esc(lead.name)}</div>
          <div class="sg-note sg-muted">${esc(g.note || '')}</div>
          <div class="sg-meter sg-muted ${full ? 'sg-full' : ''}"><progress max="${g.size}" value="${g.players.length}" aria-label="Belegte Plätze"></progress>
            <span>${g.players.length}/${g.size} belegt</span></div>
          <div class="sg-heading sg-bottom">
            ${host ? button('manage', 'Runde verwalten', g.id, 'outline-primary') : controls || '<span class="chip">Voll</span>'}
            ${button('details', 'Details ' + icon('chevron-down'), g.id, 'ghost')}
          </div>
          <details class="sg-tools"><summary hidden>Details und Teilnehmer</summary>
            <div class="sg-stack">
                <p>${date(g.start)} – ${date(g.end)} Uhr · Leitung · ${esc(lead.name)}</p>
                ${g.spotlight ? '<strong>Spotlight bis ' + date(g.boostUntil) + '</strong>' : ''}
                ${g.note ? '<div>' + esc(g.note) + '</div>' : ''}
                <div>${g.players.map((p) => esc(p.name) + (p.tags ? ' (' + esc(p.tags) + ')' : '')).join(', ')}</div>
                ${lead.stats ? '<p>' + esc(lead.name) + ' · ' + lead.stats.hosted + ' Suchen · ' + lead.stats.joined + ' Teilnahmen</p>' : ''}
                ${g.shop ? '<a rel="noopener noreferrer" target="_blank" href="' + esc(g.shop) + '">Zum Spiel ' + icon('box-arrow-up-right') + '</a>' : ''}
                <div class="sg-actions sg-management">${host ? controls : button('report', 'Melden', g.id)}
                ${adminControls ? button('close', 'Beenden', g.id, 'outline-danger') : ''}</div>
                ${joined && !planned && g.players.length > 1 ? '<details><summary>Mitspieler bewerten</summary>' + ratings(g.players, g.id) + '</details>' : ''}
                ${manage ? '<details><summary>Teilnehmer verwalten</summary>' + manage + '</details>' : ''}
            </div></details>
        </article>`;
    }
    function roundSection(games, planned) {
        if (!games.length) return '';
        const key = planned ? 'planned' : 'active';
        const title = planned ? 'Geplante Runden' : 'Aktive Runden';
        return `<section class="sg-stack sg-${key}" aria-labelledby="sg-${key}-title">
            <h4 id="sg-${key}-title" class="sg-section-title">${icon(planned ? 'calendar-event' : 'broadcast')}
                ${title} <span>${games.length}</span></h4>
            <div class="sg-grid">${games.map(g => card(g, planned)).join('')}</div>
        </section>`;
    }
    function filter() {
        if (!data || !page) return;
        const term = value('filter').trim().toLowerCase();
        const now = Date.now();
        const matches = data.games.filter(g => [g.game, g.platform].join(' ').toLowerCase().includes(term));
        const scopes = {
            all: () => true, active: g => Date.parse(g.start) <= now, planned: g => Date.parse(g.start) > now,
            mine: g => g.players.some(p => p.userId === ui.user.id), free: g => g.players.length < g.size
        };
        for (const el of page.querySelectorAll('[data-scope]'))
            el.querySelector('span').textContent = matches.filter(scopes[el.dataset.scope]).length;
        const games = matches.filter(scopes[scope]);
        const active = games.filter(scopes.active), planned = games.filter(scopes.planned);
        const filtered = term || scope !== 'all';
        const empty = `<div class="empty-state"><span class="empty-state-icon">${icon(filtered ? 'search' : 'controller')}</span>
            <h4 class="empty-state-title">${filtered ? 'Keine passenden Runden' : 'Noch keine Runden'}</h4>
            <p class="empty-state-text">${filtered ? 'Versuche es mit einem anderen Spiel oder einer anderen Plattform.' : 'Starte selbst eine Runde oder lass dich benachrichtigen, wenn jemand dein Spiel sucht.'}</p>
            ${filtered ? button('clear', 'Filter zurücksetzen') : button('alarm', icon('bell') + ' Spielalarm einrichten')}</div>`;
        const list = field('games');
        const html = roundSection(active, false) + roundSection(planned, true) || empty;
        if (list.previousHtml === html) return;
        const open = [...list.querySelectorAll('article')].map((article) => [
            article.dataset.game,
            { expanded: [...article.querySelectorAll('details')].map(d => d.open), mode: article.dataset.mode }
        ]);
        list.innerHTML = html;
        list.previousHtml = html;
        const previous = new Map(open);
        for (const article of list.querySelectorAll('article')) {
            const state = previous.get(article.dataset.game);
            if (state?.mode) article.dataset.mode = state.mode;
            article.querySelectorAll('details').forEach((d, i) => (d.open = !!state?.expanded[i]));
            syncDetails(article);
        }
    }
    function syncDetails(article) {
        const open = article.querySelector('.sg-tools').open;
        for (const btn of article.querySelectorAll('[data-action=details], [data-action=manage]'))
            btn.setAttribute('aria-expanded', String(open && article.dataset.mode === btn.dataset.action));
        if (article.querySelector('[data-action=manage]')) {
            article.querySelector('.sg-management').hidden = article.dataset.mode !== 'manage';
        }
    }
    function load(t) {
        if (!t) return;
        for (const key of ['game', 'size', 'note', 'platform', 'shop', 'duration'])
            field(key).value = t[key] || (key === 'duration' ? '3h' : '');
        field('voice').checked = data.rooms && t.voice !== false;
        field('extra').open = false;
        field('extra-status').textContent = t.note || t.shop ? '· vorausgefüllt' : '';
        field('preset').value = data.presets.includes(t) ? String(data.presets.indexOf(t)) : '';
        field('plan').checked = false;
        plan();
        field('start').value = '';
        field('choices').innerHTML = (t.options || [])
            .map(
                (o) => `<label>${esc(o.name)}<select class="form-select"><option value="">Offen</option>
            ${o.choices.map((c) => option(o.name + ': ' + c, c)).join('')}</select></label>`
            )
            .join('');
        if (ui.user.isAdmin)
            field('catalog').value = (t.options || []).map((o) => o.name + ': ' + o.choices.join(', ')).join('; ');
        field('title').value = t.title || '';
    }
    async function refresh(initial = false) {
        const current = ++request;
        const result = await ui.api.get('/board');
        if (!page || current !== request) return;
        data = result;
        if (initial) {
            field('tags').value = data.profile.tags || '';
            field('showTags').checked = !!data.profile.showTags;
            field('showStats').checked = data.profile.showStats !== false;
            field('color').value = data.profile.color || '#1abc9c';
            field('voice').checked = data.rooms;
            field('voice').disabled = !data.rooms;
            field('voice-option').hidden = !data.rooms;
            field('options').innerHTML = data.role
                ? button('role', 'Rolle holen') + button('unrole', 'Rolle abgeben')
                : '';
        }
        quick();
        page.querySelector('[data-action=template]').hidden = !data.template;
        const previous = value('preset') ? field('preset').selectedOptions[0]?.textContent : null;
        field('preset').innerHTML =
            option('', 'Spiel auswählen') + data.presets.map((p, i) => option(i, p.game)).join('');
        const index = data.presets.findIndex((g) => g.game === previous);
        field('preset').value = index < 0 ? '' : String(index);
        field('no-templates').hidden = data.templates.length > 0;
        field('templates').innerHTML = data.templates
            .map(
                (t) =>
                    '<div class="sg-stack"><strong>' +
                    esc(t.title) +
                    ' · ' +
                    esc(t.game) +
                    '</strong><div class="sg-actions">' +
                    button('load', 'Übernehmen', t.title) +
                    button('launch', 'Starten', t.title) +
                    button('forget', 'Löschen', t.title, 'ghost') +
                    '</div></div>'
            )
            .join('');
        const stats = data.summary.stats;
        field('summary').textContent = [
            'Ruf ' + data.summary.score,
            stats && stats.hosted + ' Suchen · ' + stats.joined + ' Teilnahmen',
            stats?.last && 'Zuletzt gespielt am ' + date(stats.last),
            stats?.favorites?.map((f) => f.game + ' (' + f.count + ')').join(', '),
            data.summary.tags
        ]
            .filter(Boolean)
            .join(' · ');
        profile.refresh(data, initial);
        field('history').innerHTML = data.history
            .map((h) => '<h4>Runde bewerten · ' + esc(h.game) + '</h4>' + ratings(h.players, h.gameId))
            .join('');
        if (ui.user.isAdmin) {
            const chosen = value('catalog-game');
            field('catalog-game').innerHTML = option('', 'Neues Spiel') + data.presets.map(g => option(g.game, g.game)).join('');
            field('catalog-game').value = chosen;
            field('bans').innerHTML = data.bans
                .map((b) => button('unlock', esc(b.userId) + ' entsperren', b.userId) + ' ' + esc(b.reason || ''))
                .join('');
            field('reports').innerHTML = data.inbox
                .map(
                    (r) =>
                        '<p>' +
                        esc(r.kind) +
                        ' · ' +
                        esc(r.userId) +
                        ' · ' +
                        esc(r.text) +
                        ' ' +
                        (r.resolved ? 'Erledigt' : button('resolve', 'Erledigt', r.id)) +
                        button('deleteReport', 'Löschen', r.id) +
                        '</p>'
                )
                .join('');
            if (!data.inbox.length) field('reports').textContent = 'Keine Meldungen.';
        }
        filter();
    }
    function round() {
        const choices = [...field('choices').querySelectorAll('select')].map((e) => e.value).filter(Boolean);
        return {
            game: value('game'),
            size: Number(value('size')),
            platform: value('platform'),
            duration: value('duration'),
            shop: value('shop'),
            note: [value('note'), ...choices].filter(Boolean).join(' · '),
            invite: field('invite').checked,
            voice: field('voice').checked,
            title: value('title'),
            start: field('plan').checked && value('start') ? new Date(value('start')).toISOString() : ''
        };
    }
    const error = (e) => showToast(e.message, 'danger');
    async function play(el) {
        if (busy || !data) return;
        const { action, id } = el.dataset;
        busy = true;
        try {
            if (action === 'details' || action === 'manage') {
                const article = el.closest('article');
                const details = article.querySelector('.sg-tools');
                details.open = !details.open || article.dataset.mode !== action;
                article.dataset.mode = action;
                return syncDetails(article);
            }
            if (action === 'close' && !await ui.helpers.showConfirmDialog('Diese Runde für alle beenden? Die Suche wird geschlossen.', 'Runde beenden', { danger: true })) return;
            if (action === 'editCatalog') {
                load(data.presets.find(g => g.game === value('catalog-game')) || { size: 4, duration: '3h' });
                view('create');
                field('editor').open = true;
                field('game').focus();
                return;
            }
            if (action === 'clear') {
                field('filter').value = '';
                return selectScope('all');
            }
            if (action === 'back') return view('board');
            if (action === 'alarm') {
                view('profile');
                field('watch').focus();
                return;
            }
            if (action === 'more') {
                expanded = !expanded;
                quick();
                if (!expanded) field('quick').scrollIntoView({ block: 'center' });
                return;
            }
            if (action === 'create' && field('plan').checked && !value('start')) {
                field('start').focus();
                return showToast('Bitte wähle eine Startzeit.', 'warning');
            }
            if (action === 'template') {
                load(data.template);
                field('game').focus();
                return;
            }
            if (action === 'load') {
                load(data.templates.find((t) => t.title === id));
                field('game').focus();
                return;
            }
            if (action === 'statistics') {
                const stats = await ui.api.get('/statistics?days=' + value('days'));
                const list = (rows) => rows.map(([key, n]) => esc(key) + ' (' + n + ')').join(', ');
                field('statistics').innerHTML =
                    '<p>' +
                    stats.total +
                    ' Runden · Ø ' +
                    stats.average +
                    ' Spieler · maximal ' +
                    stats.maximum +
                    '</p><p>Spiele · ' +
                    list(stats.games) +
                    '</p><p>Plattformen · ' +
                    list(stats.platforms) +
                    '</p><p>Startzeiten (UTC) · ' +
                    list(stats.hours) +
                    '</p>';
                return;
            }
            if (action === 'export' || action === 'erase') {
                const result = await ui.api.post('/' + action, { target: value('target') }, { password: true });
                if (!result) return;
                if (action === 'export') {
                    const url = URL.createObjectURL(
                        new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' })
                    );
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'spielesuche.json';
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    return;
                }
                showToast(result, 'success');
            } else if (action === 'ban' || action === 'unlock' || action === 'manualBan') {
                await ui.api.post('/ban', {
                    target: action === 'manualBan' ? value('target') : id,
                    remove: action === 'unlock',
                    reason: value('reason')
                });
            } else if (action !== 'refresh') {
                const body = { action, id };
                if (['create', 'save', 'presetSave', 'presetDelete'].includes(action)) Object.assign(body, round());
                if (action === 'presetSave') body.options = value('catalog');
                if (action === 'launch' || action === 'forget') body.title = id;
                if (action === 'watch' || action === 'squad') body.game = profile.serialize(action);
                if (action === 'color') body.color = value('color');
                if (action === 'profile')
                    Object.assign(body, {
                        tags: value('tags'),
                        showStats: field('showStats').checked,
                        showTags: field('showTags').checked
                    });
                if (action === 'feedback') Object.assign(body, { kind: value('kind'), reason: value('feedback') });
                if (['up', 'down', 'kick'].includes(action)) [body.id, body.target] = id.split(':');
                if (action === 'extend10') Object.assign(body, { action: 'extend', duration: '10m' });
                if (action === 'extend30') Object.assign(body, { action: 'extend', duration: '30m' });
                const msg = await ui.api.post('/play', body);
                showToast(msg, 'success');
                if (['create', 'launch'].includes(action) && page) {
                    field('filter').value = '';
                    if (action === 'create') {
                        load({ size: 4, duration: '3h' });
                        field('invite').checked = false;
                    }
                    selectScope('all');
                    view('board');
                }
            }
            await refresh();
        } catch (e) {
            error(e);
        } finally {
            busy = false;
        }
    }
    ui.actions.register({
        play,
        pick: profile.pick,
        find: profile.find,
        searchGames: quick,
        filter,
        plan,
        view: (el) => view(el.dataset.view),
        scope: (el) => selectScope(el.dataset.scope),
        preset: (el) => load(el.value ? data?.presets[el.value] : { size: 4, duration: '3h' }),
        quick: (el) => {
            load(data.presets[el.dataset.index]);
            view('create');
            field('game').focus();
        }
    });
    ui.addPage({
        title: 'Spielesuche',
        access: 'member',
        tab: { label: 'Spielesuche', icon: 'bi-controller' },
        render(container) {
            container.innerHTML = layout({ button, input, check, option, admin: ui.user.isAdmin });
            page = field('page');
            expanded = false;
            scope = 'all';
            view('board', false);
            field('duration').value = '3h';
            clearInterval(timer);
            timer = setInterval(() => {
                if (!busy) refresh().catch(error);
            }, 30000);
            return refresh(true).catch(error);
        },
        leave() {
            clearInterval(timer);
            profile.stop();
            page = null;
            data = null;
            request++;
        }
    });
}
