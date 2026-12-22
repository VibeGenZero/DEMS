/** A private request editor. Keep drafts in the active DOM only. */
const categories = { allgemein: 'Allgemein', technik: 'Technik', event: 'Event', moderation: 'Moderation' };
const states = { open: 'Offen', working: 'In Bearbeitung', closed: 'Geschlossen' };
const date = value => new Date(value).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
const idOf = draft => draft.dataset.request ||= crypto.randomUUID();
const field = key => document.getElementById('support-' + key);

export function register(ui) {
    const { escapeHtml: esc, showToast, showConfirmDialog, emptyState } = ui.helpers;
    let active, stop, revision = 0, pending = false;
    const root = '/tickets';

    function notice(message) { field('notice').textContent = message; }

    function list(value) {
        field('heading').textContent = value.team ? 'Anfragen für das Supportteam' : 'Meine Anfragen';
        field('list').innerHTML = value.tickets.map(row =>
            '<button type="button" class="btn btn-secondary text-start text-wrap" data-click="p:support-tickets:select" data-id="' +
            esc(row.id) + '"' + (active?.id === row.id ? ' aria-current="true"' : '') + '>' +
            '<strong>' + esc(categories[row.category]) + '</strong> · ' + esc(states[row.status]) +
            '<small class="d-block mt-1">' + esc(date(row.updatedAt)) + (row.mine ? ' · Bei mir' : row.own ? ' · Eigene Anfrage' : '') + '</small></button>'
        ).join('') || '<p class="text-secondary">Keine Anfragen vorhanden.</p>';
        field('offline').textContent = value.offline ? 'Discord ist nicht erreichbar. Es sind nur deine eigenen Anfragen verfügbar.' : '';
    }

    function controls(ticket) {
        const action = (name, label) => '<button type="button" class="btn btn-secondary btn-sm" data-click="p:support-tickets:change" data-action="' +
            name + '">' + label + '</button>';
        if (ticket.status === 'closed') return ticket.team ? action('reopen', 'Wieder öffnen') : '';
        const assign = ticket.team ? (ticket.mine ? action('release', 'Freigeben') : action('claim', 'Übernehmen')) : '';
        return assign + action('close', 'Anfrage schließen');
    }

    function history(ticket) {
        const previous = active;
        active = ticket;
        field('title').textContent = categories[ticket.category] + ' · ' + states[ticket.status];
        field('assignment').textContent = ticket.mine ? 'Du bearbeitest diese Anfrage.' :
            ticket.assigned ? 'Ein Teammitglied kümmert sich darum.' : 'Noch nicht zugewiesen.';
        if (previous?.id !== ticket.id || previous?.status !== ticket.status || previous?.mine !== ticket.mine || previous?.team !== ticket.team) {
            field('actions').innerHTML = controls(ticket);
        }
        field('history').innerHTML = ticket.messages.map(message =>
            '<article class="border rounded p-3 text-break"><small class="text-secondary">' +
            (message.internal ? '<strong>Interne Notiz</strong>' : message.staff ? 'Supportteam' : 'Mitglied') +
            ' · ' + (message.origin === 'discord' ? 'Discord' : 'Web') + ' · ' + esc(date(message.createdAt)) +
            '</small><p class="mt-1 mb-0">' + esc(message.text).replaceAll('\n', '<br>') + '</p></article>'
        ).join('');
        field('reply-area').hidden = ticket.status === 'closed';
        field('note-area').hidden = !ticket.team;
        if (!ticket.team) field('note').checked = false;
        field('detail').hidden = false;
        field('empty').hidden = true;
    }

    function clearPrivate() {
        active = null;
        for (const key of ['history', 'actions', 'list', 'title', 'assignment']) field(key).replaceChildren();
        reset(field('reply'));
        field('note').checked = false;
        field('detail').hidden = true;
        field('empty').hidden = false;
    }

    function watch() {
        stop?.();
        stop = ui.api.watch(active ? root + '/' + active.id : root, {
            apply: active ? history : list, denied: clearPrivate, status: notice,
            revision: () => revision, ready: () => !pending
        });
    }

    async function run(work) {
        if (pending) return;
        pending = true;
        const current = ++revision;
        const valid = () => revision === current;
        notice('');
        try {
            const previousId = active?.id;
            await work(valid);
            if (!valid()) return;
            const rows = await ui.api.get(root);
            if (!valid()) return;
            list(rows);
            if (previousId && !active) {
                const previous = [...field('list').querySelectorAll('button')].find(button => button.dataset.id === previousId);
                (previous || field('heading')).focus();
            }
            watch();
        } catch (error) {
            if (valid()) notice(error.message);
        } finally { if (valid()) pending = false; }
    }

    async function leaveDraft() {
        return !field('reply').value.trim() || await showConfirmDialog('Den noch nicht gesendeten Antwortentwurf verwerfen?');
    }

    function reset(input) {
        input.value = '';
        delete input.dataset.request;
    }

    async function open(id, valid) {
        const ticket = await ui.api.get(root + '/' + id);
        if (!valid()) return;
        if (active?.id !== id) {
            reset(field('reply'));
            field('note').checked = false;
        }
        history(ticket);
        field('title').focus();
    }

    ui.actions.register({
        async back() {
            if (pending || !active) return;
            const current = revision;
            const confirmed = await leaveDraft();
            if (current !== revision || !active) return;
            if (!confirmed) return field('reply').focus();
            return run(() => {
                stop?.();
                clearPrivate();
            });
        },
        select: button => run(async valid => {
            if (button.dataset.id !== active?.id && !await leaveDraft()) return;
            await open(button.dataset.id, valid);
        }),
        refresh: () => run(async valid => {
            if (active) await open(active.id, valid);
        }),
        edit: input => { delete input.dataset.request; },
        create: () => run(async valid => {
            const input = field('draft');
            if (!input.value.trim()) { input.focus(); return notice('Beschreibe dein Anliegen.'); }
            if (!await leaveDraft()) return;
            const ticket = await ui.api.post(root, {
                category: field('category').value, text: input.value, requestId: idOf(input)
            });
            if (!valid()) return;
            reset(input);
            reset(field('reply'));
            field('note').checked = false;
            history(ticket);
            if (ticket.warning) showToast(ticket.warning, 'warning');
            field('title').focus();
        }),
        send: () => run(async valid => {
            const input = field('reply');
            if (!active || !input.value.trim()) { input.focus(); return notice('Schreibe eine Antwort.'); }
            const ticket = await ui.api.post(root + '/' + active.id + '/messages', {
                text: input.value, internal: active.team && field('note').checked, requestId: idOf(input)
            });
            if (!valid()) return;
            reset(input);
            field('note').checked = false;
            history(ticket);
            if (ticket.warning) showToast(ticket.warning, 'warning');
            input.focus();
        }),
        change: button => run(async valid => {
            const action = button.dataset.action;
            if (action === 'close' && !await showConfirmDialog('Diese Anfrage schließen? Nach 30 Tagen wird sie gelöscht.')) return;
            const ticket = await ui.api.put(root + '/' + active.id, { action });
            if (!valid()) return;
            history(ticket);
            field('title').focus();
        })
    });

    ui.addPage({
        title: 'Support', access: 'member',
        render(container) {
            active = null;
            pending = false;
            stop?.();
            container.innerHTML = `<div class="row g-3">
                <div class="col-12 col-lg-5">
                    <section class="glass-card card-padded d-grid gap-2">
                        <h3 class="h5 mb-0">Private Anfrage</h3>
                        <p class="text-secondary mb-0">Nur du und das zuständige Supportteam können die Unterhaltung lesen. Geschlossene Anfragen werden nach 30 Tagen gelöscht.</p>
                        <label for="support-category">Kategorie</label>
                        <select id="support-category" class="form-select">${Object.entries(categories).map(([id, name]) =>
                            '<option value="' + id + '">' + name + '</option>').join('')}</select>
                        <label for="support-draft">Dein Anliegen</label>
                        <textarea id="support-draft" class="form-control" rows="4" maxlength="1400" data-input="p:support-tickets:edit"></textarea>
                        <button class="btn btn-primary" type="button" data-click="p:support-tickets:create">Anfrage eröffnen</button>
                    </section>
                    <div class="page-actions justify-content-between my-3">
                        <h3 class="h5 mb-0" id="support-heading" tabindex="-1">Meine Anfragen</h3>
                        <button type="button" class="btn btn-secondary" data-click="p:support-tickets:refresh"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Aktualisieren</button>
                    </div>
                    <div class="d-grid gap-2" id="support-list"></div>
                </div>
                <div class="col-12 col-lg-7">
                    <div class="text-warning" role="status" id="support-offline"></div>
                    <div class="text-warning" role="alert" id="support-notice"></div>
                    <div id="support-empty">
                        <div class="d-none d-lg-block">${emptyState({ icon: 'headset', title: 'Dein Verlauf', text: 'Wähle eine Anfrage aus oder eröffne eine neue.' })}</div>
                    </div>
                    <section id="support-detail" class="glass-card card-padded" hidden>
                        <button type="button" class="btn btn-back mb-3" data-click="p:support-tickets:back">
                            <i class="bi bi-arrow-left" aria-hidden="true"></i> Zurück zu den Anfragen
                        </button>
                        <h3 tabindex="-1" class="h5" id="support-title"></h3><p class="text-secondary" id="support-assignment"></p>
                        <div class="page-actions mb-3" id="support-actions"></div>
                        <div class="d-grid gap-2" id="support-history"></div>
                        <div id="support-reply-area" class="mt-3">
                            <label for="support-reply">Deine Antwort</label>
                            <textarea class="form-control mt-1 mb-2" rows="4" id="support-reply" maxlength="1400" data-input="p:support-tickets:edit"></textarea>
                            <div id="support-note-area" class="mb-2" hidden><label><input id="support-note" type="checkbox" class="form-check-input">
                                Interne Notiz für das Team</label></div>
                            <button type="button" class="btn btn-primary" data-click="p:support-tickets:send">Nachricht speichern</button>
                        </div>
                    </section>
                </div></div>`;
            return run(async () => {});
        },
        leave() {
            revision++;
            pending = false;
            active = null;
            stop?.();
        }
    });
}
