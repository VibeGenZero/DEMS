const months = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

export function register(ui) {
    const { escapeHtml: esc, showToast, showConfirmDialog, emptyState } = ui.helpers;
    const field = id => document.getElementById('bd-' + id);
    let version = 0, current, busy = false;

    function edit(own) {
        const options = months.map((label, index) => '<option value="' + (index + 1) + '"' +
            (own?.month === index + 1 ? ' selected' : '') + '>' + label + '</option>').join('');
        field('editor').innerHTML = '<h2 class="h5">Mein Geburtstag</h2><p>Deine Angabe ist freiwillig. Wir speichern nur Tag und Monat sowie deine Freigaben.</p>' +
            '<div class="bd-fields"><label>Tag<input class="form-control mt-1" id="bd-day" type="number" inputmode="numeric" min="1" max="31" required aria-describedby="bd-error" value="' +
                (own?.day || '') + '"></label>' +
            '<label>Monat<select class="form-select mt-1" id="bd-month" required aria-describedby="bd-error"><option value="">Bitte wählen</option>' +
                options + '</select></label></div>' +
            '<span role="alert" class="text-danger" id="bd-error"></span>' +
            '<label><input id="bd-visible" type="checkbox" class="form-check-input" data-change="p:birthdays:visibility"' + (own?.visible ? ' checked' : '') +
            '> Tag und Monat im Kalender und auf der Startseite für Mitglieder freigeben</label>' +
            '<label><input id="bd-greet" type="checkbox" class="form-check-input"' + (own?.greet ? ' checked' : '') + (own?.visible ? '' : ' disabled') +
            '> Bei aktiver Freigabe eine persönliche Gratulation erhalten</label>' +
            '<div class="bd-actions"><button type="button" class="btn btn-primary" data-click="p:birthdays:save" id="bd-save">Geburtstag speichern</button>' +
            (own?.visible ? '<button type="button" class="btn btn-outline-secondary" data-click="p:birthdays:revoke">Freigabe widerrufen</button>' : '') +
            (own ? '<button type="button" class="btn btn-outline-danger" data-click="p:birthdays:remove">Geburtstag löschen</button>' : '') + '</div>';
    }

    function visibility() {
        field('greet').disabled = !field('visible').checked;
        if (field('greet').disabled) field('greet').checked = false;
    }

    function calendar({ year, month, days, zone }) {
        field('calendar').innerHTML = '<h2 class="h5">Geburtstagskalender</h2>' +
            '<div class="bd-actions"><button type="button" aria-label="Voriger Monat" id="bd-prev" data-step="-1" data-click="p:birthdays:move" class="btn btn-icon btn-secondary">' +
            '<i class="bi bi-chevron-left" aria-hidden="true"></i></button>' +
            '<h3 class="h6" aria-live="polite">' + months[month - 1] + ' ' + year + '</h3>' +
            '<button type="button" aria-label="Nächster Monat" id="bd-next" data-step="1" data-click="p:birthdays:move" class="btn btn-icon btn-secondary">' +
            '<i class="bi bi-chevron-right" aria-hidden="true"></i></button></div>' +
            (days.length ? '<ul class="bd-list">' + days.map(row => '<li><strong>' + row.day + '. ' + months[month - 1] + '</strong> · ' + esc(row.name) + '</li>').join('') + '</ul>'
                : emptyState({ icon: 'calendar3', title: 'Keine Geburtstage freigegeben', text: 'Für diesen Monat gibt es aktuell keine Einträge.' })) +
            '<small class="text-secondary">Zeitzone: ' + esc(zone) + ' · Der 29. Februar erscheint nur in Schaltjahren.</small>';
    }

    async function reload(active, date, updateEditor = true) {
        const path = date ? '/?month=' + date.month + '&year=' + date.year : '/';
        const data = await ui.api.get(path);
        if (active !== version) return;
        current = data;
        if (updateEditor) edit(data.own);
        calendar(data);
    }

    async function run(fn) {
        if (busy) return;
        busy = true;
        const active = version;
        try {
            await fn(active);
        } catch (error) {
            if (active === version) showToast(error.message, 'danger');
        } finally {
            busy = false;
        }
    }

    function move(target) {
        const next = new Date(Date.UTC(current.year, current.month - 1 + Number(target.dataset.step), 1));
        return run(async active => {
            await reload(active, { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 }, false);
            if (active === version) document.getElementById(target.id).focus();
        });
    }

    function invalid(key, text) {
        field('error').textContent = text;
        field(key).setAttribute('aria-invalid', 'true');
        field(key).focus();
    }

    function save() {
        const day = Number(field('day').value);
        const month = Number(field('month').value);
        for (const id of ['day', 'month']) field(id).removeAttribute('aria-invalid');
        field('error').textContent = '';
        if (!month) return invalid('month', 'Wähle deinen Geburtsmonat aus.');
        const max = new Date(Date.UTC(2000, month, 0)).getUTCDate();
        if (!Number.isInteger(day) || day < 1 || day > max) {
            return invalid('day', 'Im ' + months[month - 1] + ' ist ein Tag von 1 bis ' + max + ' möglich.');
        }
        const body = { day, month, visible: field('visible').checked, greet: field('greet').checked };
        return run(async active => {
            await ui.api.put('/', body);
            await reload(active, { month, year: current.year });
            if (active === version) {
                field('save').focus();
                showToast('Dein Geburtstag wurde gespeichert.', 'success');
            }
        });
    }

    function revoke() {
        return run(async active => {
            await ui.api.post('/revoke', {});
            await reload(active, current);
            if (active === version) {
                field('visible').focus();
                showToast('Deine Freigabe wurde widerrufen.', 'success');
            }
        });
    }

    function remove() {
        return run(async active => {
            if (!await showConfirmDialog('Deinen Geburtstag und beide Freigaben löschen?', 'Löschen', { danger: true })) return;
            await ui.api.delete('/');
            await reload(active, current);
            if (active === version) {
                field('day').focus();
                showToast('Dein Geburtstag wurde gelöscht.', 'success');
            }
        });
    }

    ui.actions.register({ visibility, move, save, revoke, remove });
    ui.addPage({
        access: 'member', title: 'Geburtstage',
        async render(container, param) {
            const active = ++version;
            container.innerHTML = '<div id="bd-page" class="birthday-page"><section class="glass-card bd-panel" id="bd-editor"></section>' +
                '<section class="glass-card bd-panel" id="bd-calendar"></section></div>';
            await reload(active);
            if (param === 'profile' && active === version) field('day').focus();
            if (param === 'calendar' && active === version) field('prev').focus();
        },
        leave() { version++; current = null; }
    });
}
