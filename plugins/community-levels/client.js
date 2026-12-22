export function register(ui) {
    const { escapeHtml: esc, showToast, emptyState } = ui.helpers;
    const field = id => document.getElementById('cl-' + id);
    let version = 0, busy = false, data, count = 20;

    function summary({ progress, settings }) {
        const { level, points, next, percent } = progress;
        const goal = next ? 'Noch ' + (next - points) + ' Punkte bis Level ' + (level + 1) + ' bei ' + next + ' Punkten.' : 'Höchstes Level erreicht.';
        return '<section class="glass-card cl-account"><h2 class="h5 mb-0" tabindex="-1" id="cl-heading">Level ' + level + '</h2>' +
            '<p class="cl-total">' + points + ' Punkte</p><progress max="100" value="' + percent + '" aria-label="Fortschritt zum nächsten Level">' +
            percent + ' %</progress><p>' + goal + '</p><h3 class="h6 mb-0">So sammelst du Punkte</h3>' +
            '<p>Ein Check-in bringt ' + settings.checkinPoints + ' Punkte. Bei Eventende erhältst du für deine bestätigte Teilnahme ' +
            settings.attendancePoints + ' Punkte. Bei Events mit Check-in zählt nur die eingecheckte Teilnahme.</p>' +
            '<p>Levelschwellen: ' + esc(settings.thresholds.join(' · ')) + '</p></section>';
    }

    function activities() {
        const entries = data.activities;
        const items = entries.slice(0, count).map(({ at, amount, kind, title }) => {
            const description = (amount < 0 ? 'Korrektur · ' : '') + (kind === 'attendance' ? 'Teilnahme' : 'Check-in');
            return '<li><div><strong>' + esc(title) + '</strong><br>' + description + '<br><time datetime="' + esc(at) + '">' +
                esc(new Date(at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })) + '</time></div>' +
                '<strong>' + (amount > 0 ? '+' : '') + amount + ' Punkte</strong></li>';
        }).join('');
        field('entries').innerHTML = '<h2 class="h5 mb-0">Meine Aktivitäten</h2>' + (items ? '<ol class="cl-list">' + items + '</ol>' :
            emptyState({ icon: 'journal', title: 'Noch keine Buchungen', text: 'Sobald du Punkte erhältst, siehst du hier den Anlass.' })) +
            (entries.length > count ? '<button type="button" class="btn btn-outline-secondary" id="cl-more" data-click="p:community-levels:more">Weitere Buchungen</button>' : '');
    }

    function more() {
        count += 20;
        activities();
        const firstNew = field('entries').querySelectorAll('li')[count - 20];
        if (firstNew) {
            firstNew.tabIndex = -1;
            firstNew.focus();
        }
    }

    function ranking({ settings, ranking, visible }) {
        if (!settings.ranking && !visible) return '';
        const items = ranking.map((row, i) => '<li><span>' + (i + 1) + '. ' + esc(row.name) + '</span><strong>Level ' + row.level +
            ' · ' + row.points + ' Punkte</strong></li>').join('');
        return '<section class="glass-card cl-panel"><h2 class="h5 mb-0">Freiwillige Rangliste</h2>' +
            (settings.ranking ? '<p>Die ersten 25 freigegebenen Konten werden mit Namen, Level und Punkten angezeigt. Deine Buchungen bleiben privat.</p>'
                : '<p>Die Rangliste ist derzeit deaktiviert. Du kannst deine Freigabe trotzdem zurücknehmen.</p>') +
            '<button type="button" class="btn btn-outline-secondary" data-click="p:community-levels:share" id="cl-share">' +
            (visible ? 'Ranglistenfreigabe zurücknehmen' : 'Mein Level für die Rangliste freigeben') + '</button>' +
            (settings.ranking ? (items ? '<ol id="cl-ranking" class="cl-list">' + items + '</ol>' : '<p>Noch keine Freigaben.</p>') : '') + '</section>';
    }

    function editor(settings) {
        return '<section class="glass-card cl-panel"><h2 class="h5 mb-0">Punkteregeln</h2><p>Die Schwellen gelten sofort. Geänderte Punktwerte gelten für neue Gutschriften.</p>' +
            '<label>Levelschwellen, aufsteigend und mit Kommas getrennt<input class="form-control mt-1" id="cl-thresholds" required value="' +
                esc(settings.thresholds.join(', ')) + '"></label>' +
            '<label>Punkte pro Teilnahme<input class="form-control mt-1" type="number" id="cl-attendance" min="1" max="1000000" required value="' + settings.attendancePoints + '"></label>' +
            '<label>Punkte pro Check-in<input class="form-control mt-1" type="number" id="cl-checkin" min="1" max="1000000" required value="' + settings.checkinPoints + '"></label>' +
            '<label><input id="cl-enabled" type="checkbox" class="form-check-input"' + (settings.ranking ? ' checked' : '') + '> Freiwillige Rangliste ermöglichen</label>' +
            '<button type="button" class="btn btn-primary" id="cl-save" data-click="p:community-levels:save">Punkteregeln speichern</button></section>';
    }

    async function reload(active) {
        const response = await ui.api.get('/');
        if (active !== version) return;
        data = response;
        field('page').innerHTML = summary(data) + '<section class="glass-card cl-panel" id="cl-entries"></section>' +
            ranking(data) + (ui.user.isAdmin ? editor(data.settings) : '');
        activities();
    }

    async function write(path, body, focus) {
        if (busy) return;
        busy = true;
        const active = version;
        try {
            await ui.api.put(path, body);
            await reload(active);
            if (active === version) {
                (field(focus) || field('heading')).focus();
                showToast('Deine Änderungen wurden gespeichert.', 'success');
            }
        } catch (error) {
            if (active === version) showToast(error.message, 'danger');
        } finally { busy = false; }
    }

    function save() {
        for (const id of ['thresholds', 'attendance', 'checkin']) if (!field(id).reportValidity()) return;
        return write('/settings', {
            thresholds: field('thresholds').value.split(',').map(Number),
            attendancePoints: Number(field('attendance').value),
            checkinPoints: Number(field('checkin').value),
            ranking: field('enabled').checked
        }, 'save');
    }
    function share() { return write('/visibility', { visible: !data.visible }, 'share'); }

    ui.actions.register({ more, share, save });
    ui.addPage({
        access: 'member', title: 'Community-Level', tab: { label: 'Community-Level', icon: 'bi-bar-chart' },
        render(container) {
            count = 20;
            container.innerHTML = '<div id="cl-page"></div>';
            return reload(++version);
        },
        leave() { version++; data = null; }
    });
}
