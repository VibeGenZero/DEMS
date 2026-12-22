export function register(ui) {
    const { escapeHtml: esc, showToast, showConfirmDialog, emptyState } = ui.helpers;
    const field = id => document.getElementById('tn-' + id);
    let data, generation = 0, busy = false, source = 0, seeds = [];
    let tree = false;

    function drawSetup() {
        const panel = field('setup');
        if (!panel) return;
        panel.innerHTML = '<h2 class="h5 mb-0">Turnier anlegen</h2>' +
            '<label for="tn-source" class="form-label mb-0">Event mit bestätigten Teams</label>' +
            '<select id="tn-source" class="form-select" data-change="p:tournaments:selectEvent">' +
            data.sources.map((row, i) => '<option value="' + i + '"' + (i === source ? ' selected' : '') + '>' + esc(row.title) + '</option>').join('') +
            '</select><h3 class="h6 mb-0">Setzliste</h3><p>Die stärksten Teams stehen oben und erhalten zuerst ein Freilos. Die Reihenfolge bleibt nach dem Start fest.</p>' +
            '<ol>' + seeds.map(({ name }, i) => '<li><div class="tn-row"><strong>' + esc(name) + '</strong>' +
                [-1, 1].map(step => '<button type="button" class="btn btn-icon btn-secondary" data-click="p:tournaments:move" ' +
                    'id="tn-seed-' + i + '-' + step + '" data-index="' + i + '" data-step="' + step + '" aria-label="' + esc(name) +
                    (step < 0 ? ' nach oben' : ' nach unten') + '"' + (seeds[i + step] ? '' : ' disabled') + '>' +
                    '<i aria-hidden="true" class="bi bi-arrow-' + (step < 0 ? 'up' : 'down') + '"></i></button>').join('') +
                '</div></li>').join('') + '</ol>' +
            '<button type="button" class="btn btn-primary" data-click="p:tournaments:create">Turnier starten</button>';
    }

    function selectEvent(target) {
        source = Number(target?.value || 0);
        seeds = [...(data.sources[source]?.teams || [])];
        drawSetup();
        if (target) field('source').focus();
    }

    function move(target) {
        const index = Number(target.dataset.index);
        const step = Number(target.dataset.step);
        const next = index + step;
        if (busy || !seeds[next]) return;
        [seeds[index], seeds[next]] = [seeds[next], seeds[index]];
        drawSetup();
        field('seed-' + next + '-' + (seeds[next + step] ? step : -step)).focus();
    }

    function tournament(game, n) {
        const names = new Map(game.seeds.map((team, i) => [team.id, (i + 1) + '. ' + esc(team.name)]));
        function side(match, key) {
            const id = match[key];
            if (!id) return '<span class="text-secondary">' + (match.bye ? 'Freilos' : 'Noch offen') + '</span>';
            const winner = match.winner === id;
            const label = names.get(id) + (winner ? ' · ' + (match.bye ? 'weiter' : 'gewonnen') : '');
            if (!game.manage || !match.a || !match.b) return winner ? '<strong>' + label + '</strong>' : '<span>' + label + '</span>';
            return '<button type="button" class="btn ' + (winner ? 'btn-primary' : 'btn-outline-secondary') + '" ' +
                'data-click="p:tournaments:score" id="tn-result-' + n + '-' + match.id + '-' + key + '" data-index="' + n +
                '" data-match="' + match.id + '" data-team="' + esc(id) + '" aria-pressed="' + winner + '">' + label + '</button>';
        }
        const champion = game.champion ? '<p class="tn-winner"><i class="bi bi-trophy" aria-hidden="true"></i> Turniersieg für ' +
            esc(game.seeds.find(team => team.id === game.champion).name) + '</p>' : '';
        const controls = game.manage ? '<div class="tn-row"><span class="chip">' + (game.published ? 'Freigegeben' : 'Nur für die Leitung') +
            '</span><button type="button" class="btn btn-outline-secondary" data-click="p:tournaments:publish" id="tn-publish-' + n +
            '" data-index="' + n + '">' + (game.published ? 'Freigabe zurücknehmen' : 'Ergebnisse freigeben') + '</button></div>' +
            '<p>Wähle pro Begegnung das siegreiche Team. Jede Änderung setzt die Freigabe zurück.</p>' : '';
        return '<article class="glass-card tn-card"><h2 class="h5 mb-0" tabindex="-1" id="tn-name-' + n + '">' + esc(game.title) + '</h2>' +
            controls + champion + '<div class="tn-board' + (tree ? ' tn-tree' : '') + '"' +
            (tree ? ' tabindex="0" role="region" aria-label="Turnierbaum, seitlich verschiebbar"' : '') + '>' +
            game.rounds.map((round, i) => '<section><h3 class="h6 mb-0">' + (i === game.rounds.length - 1 ? 'Finale' : 'Runde ' + (i + 1)) + '</h3><ol>' +
                round.map(match => '<li><span class="text-secondary">Begegnung ' + match.id + '</span>' +
                    side(match, 'a') + side(match, 'b') + '</li>').join('') + '</ol></section>').join('') + '</div></article>';
    }

    function draw() {
        const rows = data.tournaments;
        field('games').innerHTML = rows.length ? '<button type="button" class="btn btn-outline-secondary" id="tn-view" ' +
            'data-click="p:tournaments:toggle">' + (tree ? 'Rundenliste anzeigen' : 'Turnierbaum anzeigen') + '</button>' +
            rows.map(tournament).join('') : emptyState({ icon: 'trophy', title: 'Noch keine Ergebnisse',
                text: 'Sobald die Leitung ein Turnier freigibt, siehst du hier die Begegnungen.' });
    }

    function toggle() {
        tree = !tree;
        draw();
        field('view').focus();
    }

    async function reload(version) {
        const response = await ui.api.get('/');
        if (version !== generation) return;
        data = response;
        field('page').innerHTML = (data.sources.length ? '<section class="glass-card tn-card" id="tn-setup"></section>' : '') + '<div id="tn-games"></div>';
        selectEvent();
        draw();
    }

    async function change(action, focus) {
        if (busy) return;
        const version = generation;
        busy = true;
        try {
            if (!await action() || version !== generation) return;
            await reload(version);
            if (version === generation) field(focus)?.focus();
        } catch (error) {
            if (version === generation) showToast(error.message, 'danger');
        } finally {
            busy = false;
        }
    }

    function create() {
        return change(async () => {
            if (!await showConfirmDialog('Diese Setzliste verbindlich für das Turnier übernehmen?', 'Starten')) return;
            return ui.api.post('/', { eventId: data.sources[source].id, seeds: seeds.map(team => team.id) });
        }, 'name-' + data.tournaments.length);
    }

    function score(target) {
        const { index, match, team } = target.dataset;
        const game = data.tournaments[index];
        return change(async () => {
            const save = confirm => ui.api.put('/' + encodeURIComponent(game.id) + '/results', { match, winner: team, revision: game.revision, confirm });
            const result = await save(false);
            if (!result.confirmReset) return result;
            const warning = 'Die folgenden Begegnungen müssen neu gespielt werden: ' + result.confirmReset.join(', ') + '. Ergebnisse zurücksetzen?';
            if (await showConfirmDialog(warning, 'Zurücksetzen', { danger: true })) return save(true);
        }, target.id.slice(3));
    }

    function publish(target) {
        const game = data.tournaments[target.dataset.index];
        return change(() => ui.api.put('/' + encodeURIComponent(game.id) + '/publish', {
            revision: game.revision, published: !game.published
        }), target.id.slice(3));
    }

    ui.actions.register({ selectEvent, move, toggle, create, score, publish });
    ui.addPage({
        access: 'member', title: 'Turniere', tab: { label: 'Turniere', icon: 'bi-trophy' },
        render(container) {
            container.innerHTML = '<div id="tn-page"></div>';
            return reload(++generation);
        },
        leave() { generation++; }
    });
}
