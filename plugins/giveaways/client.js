const statuses = { draft: 'Entwurf', active: 'Teilnahme offen', ended: 'Beendet', drawn: 'Ausgelost' };
const controls = { draft: ['start', 'Gewinnspiel starten'], active: ['end', 'Jetzt beenden'], ended: ['draw', 'Einmalig auslosen'], drawn: ['publish', 'Ergebnis freigeben'] };

export function register(ui) {
    const { escapeHtml: esc, showToast, showConfirmDialog, emptyState } = ui.helpers;
    const field = name => document.getElementById('gv-' + name);
    let version = 0, busy = false;

    function editor(data) {
        return '<section class="glass-card gv-card"><h2 class="h5 mb-0">Gewinnspiel anlegen</h2>' +
            '<label for="gv-title">Titel</label><input id="gv-title" class="form-control" maxlength="100" required>' +
            '<label for="gv-rules">Teilnahmebedingungen</label><textarea id="gv-rules" class="form-control" rows="3" maxlength="1500" required></textarea>' +
            '<div class="gv-fields"><label>Teilnahme bis (' + esc(data.zone) + ')<input id="gv-until" type="datetime-local" class="form-control mt-1" required></label>' +
            '<label>Anzahl der Gewinne<input id="gv-count" type="number" class="form-control mt-1" min="1" max="50" value="1" required></label></div>' +
            '<label><input id="gv-role" type="checkbox" class="form-check-input"' + (data.roleConfigured ? '' : ' disabled') + '> Nur mit der in den Plugin-Einstellungen festgelegten Discord-Rolle</label>' +
            '<button type="button" class="btn btn-primary" data-click="p:giveaways:create">Entwurf speichern</button></section>';
    }

    function card(row, data) {
        const id = esc(row.id);
        const date = value => esc(new Date(value).toLocaleString('de-DE', { timeZone: data.zone, dateStyle: 'medium', timeStyle: 'short' }));
        let actions = '', result = '';
        if (row.status === 'active' && (row.joined || row.eligible)) {
            actions = '<button type="button" class="btn btn-' + (row.joined ? 'outline-secondary' : 'primary') +
                '" data-click="p:giveaways:participate" data-id="' + id + '" data-joined="' + row.joined + '">' +
                (row.joined ? 'Teilnahme zurückziehen' : 'Freiwillig teilnehmen') + '</button>';
        }
        if (ui.user.isAdmin && (!row.published || row.noticeFailures)) {
            const [command, label] = controls[row.status];
            actions += '<button type="button" class="btn btn-outline-secondary" data-click="p:giveaways:manage" data-id="' +
                id + '" data-command="' + command + '">' + (row.noticeFailures ? 'Benachrichtigung erneut versuchen' : label) + '</button>';
        }
        if (row.winners) {
            result = '<h3 class="h6 mb-0">' + (row.published ? 'Ergebnis' : 'Vorschau · nur für die Leitung') + '</h3>' +
                '<p>Ausgelost am ' + date(row.drawnAt) + '</p>' +
                (row.winners.length ? '<ul>' + row.winners.map(name => '<li>' + esc(name) + '</li>').join('') + '</ul>' : '<p>Keine Gewinne vergeben.</p>');
            if (!row.published) result += '<p>Mit der Freigabe werden die Namen für Mitglieder sichtbar.' +
                (data.notify ? ' Die Gewinner erhalten eine persönliche Benachrichtigung gemäß ihren Einstellungen.' : '') + '</p>';
            if (row.noticeFailures) result += '<p role="status">Noch ausstehende Benachrichtigungen: ' + row.noticeFailures + '</p>';
        } else if (row.status === 'drawn') result = '<p>Das Ergebnis wird noch geprüft.</p>';
        return '<article class="glass-card gv-card"><h2 class="h5 mb-0" id="gv-item-' + id + '" tabindex="-1">' + esc(row.title) +
            '</h2><span class="chip">' + statuses[row.status] + '</span><p class="gv-rules">' + esc(row.rules) + '</p>' +
            '<p>' + (row.endedAt ? 'Beendet am ' + date(row.endedAt) : 'Teilnahme bis ' + date(row.until)) + ' (' + esc(data.zone) + ')</p>' +
            '<p>Teilnahmen: ' + row.participants + ' · Gewinne: ' + row.count + '</p>' +
            (row.roleRequired ? '<p>' + (row.eligible ? 'Rollenbedingung erfüllt.' : 'Dir fehlt die erforderliche Discord-Rolle.') + '</p>' : '') +
            (row.joined ? '<p>Du nimmst teil.</p>' : '') + result +
            (actions ? '<div class="gv-actions">' + actions + '</div>' : '') + '</article>';
    }

    async function reload(active, initial = false) {
        const data = await ui.api.get('/');
        if (active !== version) return;
        if (initial) field('page').innerHTML = (ui.user.isAdmin ? editor(data) : '') + '<div id="gv-list"></div>';
        field('list').innerHTML = data.giveaways.map(row => card(row, data)).join('') ||
            emptyState({ icon: 'gift', title: 'Noch kein Gewinnspiel', text: 'Neue Verlosungen findest du hier.' });
    }

    async function change(run) {
        if (busy) return;
        busy = true;
        const active = version;
        try {
            const id = await run();
            if (id && active === version) {
                await reload(active);
                if (active === version) field('item-' + id)?.focus();
            }
        } catch (error) {
            if (active === version) showToast(error.message, 'danger');
        } finally {
            busy = false;
        }
    }

    function create() {
        for (const name of ['title', 'rules', 'until', 'count']) if (!field(name).reportValidity()) return;
        const draft = { title: field('title').value, rules: field('rules').value, until: field('until').value,
            count: Number(field('count').value), requireRole: field('role').checked };
        const active = version;
        return change(async () => {
            const row = await ui.api.post('/', draft);
            if (active === version) {
                for (const name of ['title', 'rules', 'until']) field(name).value = '';
                field('count').value = '1';
                field('role').checked = false;
            }
            return row.id;
        });
    }

    function participate(target) {
        const { id, joined } = target.dataset;
        return change(async () => {
            const path = '/' + encodeURIComponent(id) + '/entry';
            if (joined === 'true') await ui.api.delete(path);
            else await ui.api.post(path, {});
            return id;
        });
    }

    function manage(target) {
        const { id, command } = target.dataset;
        return change(async () => {
            if (command === 'end' && !await showConfirmDialog('Jetzt beenden und den Teilnehmerstand endgültig festschreiben?', 'Beenden')) return;
            if (command === 'draw' && !await showConfirmDialog('Die Ziehung kann nicht wiederholt werden. Jetzt auslosen?', 'Auslosen')) return;
            await ui.api.post('/' + encodeURIComponent(id) + '/manage', { command });
            return id;
        });
    }

    ui.actions.register({ create, participate, manage });
    ui.addPage({
        access: 'member', title: 'Gewinnspiele',
        render(container) {
            container.innerHTML = '<div id="gv-page"></div>';
            return reload(++version, true);
        },
        leave() { version++; }
    });
}
