const labels = {
    submitted: 'Eingereicht', reviewing: 'In Prüfung', withdrawn: 'Zurückgezogen',
    accepted: 'Angenommen', rejected: 'Abgelehnt'
};
const terminal = status => ['withdrawn', 'accepted', 'rejected'].includes(status);
const defaultField = () => ({ label: '', type: 'textarea', required: true });

function localTime(value, timeZone) {
    if (!value) return '';
    const format = new Intl.DateTimeFormat('de-DE', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
    const parts = Object.fromEntries(format.formatToParts(new Date(value)).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function register(ui) {
    const { escapeHtml: esc, emptyState, showToast, showConfirmDialog } = ui.helpers;
    const field = id => document.getElementById('application-' + id);
    let current, data, busy = false;

    function fieldRow(item) {
        const types = Object.entries({ text: 'Kurzer Text', textarea: 'Langer Text', checkbox: 'Bestätigung' });
        return `<div class="row g-2 align-items-end mb-2" data-application-field>
            <label class="col-12 col-md-4">Feldname<input class="form-control mt-1" data-field-label maxlength="80" required value="${esc(item.label)}"></label>
            <label class="col-12 col-md-3">Feldtyp<select class="form-select mt-1" data-field-type>${types.map(([type, text]) =>
                `<option value="${type}"${item.type === type ? ' selected' : ''}>${text}</option>`).join('')}</select></label>
            <label class="col-6 col-md-2"><input class="form-check-input" type="checkbox" data-field-required${item.required ? ' checked' : ''}> Pflichtfeld</label>
            <div class="col-6 col-md-3"><button class="btn btn-sm btn-secondary" type="button" data-click="p:applications:removeField">Feld entfernen</button></div>
        </div>`;
    }

    function editor(form = {}) {
        const options = data.roles.map(role => `<option value="${esc(role.id)}"${role.id === form.reviewerRole ? ' selected' : ''}>${esc(role.name)}</option>`);
        const unknown = form.reviewerRole && !data.roles.some(role => role.id === form.reviewerRole);
        return `<div id="application-form" class="glass-card card-padded mb-3" data-id="${esc(form.id || '')}" data-version="${form.version || 0}">
            <h3 class="h5">${form.id ? 'Neue Formularversion' : 'Formular anlegen'}</h3>
            <div class="row g-2 mb-3">
                <label class="col-12 col-md-6">Titel<input class="form-control mt-1" id="application-title" maxlength="100" required value="${esc(form.title || '')}"></label>
                <label class="col-12 col-md-6">Zuständige Prüfer<select class="form-select mt-1" id="application-role">
                    <option value="">Nur Administratoren</option>${unknown ? '<option value="unavailable" selected>Rolle nicht verfügbar – bitte neu wählen</option>' : ''}${options.join('')}
                </select></label>
                <label class="col-12 col-md-6">Beginn (${esc(data.zone)})<input type="datetime-local" class="form-control mt-1" id="application-start" value="${esc(localTime(form.start, data.zone))}" required></label>
                <label class="col-12 col-md-6">Ende (${esc(data.zone)})<input type="datetime-local" class="form-control mt-1" id="application-end" value="${esc(localTime(form.end, data.zone))}" required></label>
            </div>
            <div id="application-fields">${(form.fields || [defaultField()]).map(fieldRow).join('')}</div>
            <p class="small text-secondary mt-2">Neue Versionen gelten für künftige Bewerbungen. Bisherige Antworten und Prüferzuständigkeiten bleiben erhalten.</p>
            <div class="page-actions">
                <button class="btn btn-secondary" type="button" id="application-add" data-click="p:applications:addField">Feld ergänzen</button>
                <button class="btn btn-primary" type="button" id="application-save" data-click="p:applications:saveForm">Formular speichern</button>
                ${form.id ? '<button class="btn btn-secondary" type="button" data-click="p:applications:editForm">Abbrechen</button>' : ''}
            </div>
        </div>`;
    }
    function management() {
        return `<section class="mb-3"><div id="application-editor">${editor()}</div>${data.managed.map(item =>
            `<div class="page-actions align-items-center justify-content-between mb-2 text-break" data-managed>
            <span>${esc(item.title)} · Version ${item.version}</span>
            <button type="button" class="btn btn-sm btn-secondary" id="application-edit-${esc(item.id)}"
                data-id="${esc(item.id)}" data-click="p:applications:editForm">Bearbeiten</button></div>`).join('')}</section>`;
    }

    function question(item) {
        const required = item.required ? ' required' : '';
        const title = esc(item.label) + (item.required ? ' (Pflichtfeld)' : '');
        if (item.type === 'checkbox') return `<label><input class="form-check-input" type="checkbox" data-answer${required}> ${title}</label>`;
        const attrs = `class="form-control mt-1" data-answer maxlength="2000"${required}`;
        return `<label>${title}${item.type === 'textarea' ? `<textarea rows="3" ${attrs}></textarea>` : `<input ${attrs}>`}</label>`;
    }

    function applicationForm(form) {
        const until = new Date(form.end).toLocaleString('de-DE', { timeZone: data.zone, dateStyle: 'medium', timeStyle: 'short' });
        return `<article class="glass-card card-padded mb-3 text-break" data-apply="${esc(form.id)}">
            <h3 class="h5">${esc(form.title)}</h3>
            <p class="small text-secondary">Bewerbung bis ${esc(until)} (${esc(data.zone)}) · Version ${form.version}</p>
            <div class="d-grid gap-2 mb-3">${form.fields.map(question).join('')}</div>
            <button class="btn btn-primary" type="button" data-click="p:applications:apply">Bewerben</button>
        </article>`;
    }

    function entryCard(entry, reviewing) {
        const id = esc(entry.id);
        const answers = entry.fields.map(item => {
            const answer = entry.answers[item.label];
            const value = item.type === 'checkbox' ? (answer ? 'Ja' : 'Nein') : answer || 'Keine Angabe';
            return `<dt>${esc(item.label)}</dt><dd>${esc(value)}</dd>`;
        });
        let controls = '';
        if (terminal(entry.status)) {
            controls = `${reviewing && entry.note ? `<p>Interne Notiz · ${esc(entry.note)}</p>` : ''}
                ${entry.feedback ? `<p>Rückmeldung · ${esc(entry.feedback)}</p>` : ''}
                <button class="btn btn-sm btn-secondary" type="button" data-click="p:applications:erase" id="application-delete-${id}">Löschen</button>`;
        } else if (reviewing) {
            controls = `<div class="d-grid gap-2">
                <label>Interne Notiz<textarea class="form-control mt-1" id="application-note-${id}" rows="2" maxlength="2000">${esc(entry.note)}</textarea></label>
                ${entry.status === 'submitted' ? '<button type="button" class="btn btn-primary" data-click="p:applications:step" data-status="reviewing">Prüfung beginnen</button>'
                : `<label>Rückmeldung<textarea class="form-control mt-1" id="application-feedback-${id}" rows="2" maxlength="2000"></textarea></label>
                <div class="page-actions"><button type="button" class="btn btn-primary" data-click="p:applications:step" data-status="accepted">Annehmen</button>
                <button type="button" class="btn btn-secondary" data-click="p:applications:step" data-status="rejected">Ablehnen</button></div>`}
            </div>`;
        } else {
            controls = `<button type="button" class="btn btn-sm btn-secondary" data-click="p:applications:step" data-status="withdrawn"
                id="application-withdraw-${id}">Zurückziehen</button>`;
        }
        return `<article class="glass-card card-padded text-break mb-3" ${reviewing ? 'data-review' : 'data-mine'} data-entry="${id}" data-revision="${entry.revision}">
            <h3 class="h5">${esc(entry.title)}${reviewing ? ' · ' + esc(entry.applicant) : ''}</h3>
            <p>${labels[entry.status]} · Version ${entry.version}</p><dl>${answers.join('')}</dl>${controls}
        </article>`;
    }

    async function draw(root, focus) {
        const value = await ui.api.get('/overview');
        if (current !== root) return;
        data = value;
        const available = data.forms.filter(form => !data.mine.some(entry => entry.formId === form.id && !terminal(entry.status)));
        root.innerHTML = `<p class="text-secondary" id="application-heading" tabindex="-1">Nur du und die zuständigen Prüfer sehen deine Antworten. Abgeschlossene Bewerbungen kannst du hier löschen.</p>
            ${ui.user.isAdmin ? management() : ''}
            ${data.review.length ? '<h2 class="h5">Zur Prüfung</h2>' + data.review.map(entry => entryCard(entry, true)).join('') : ''}
            ${data.mine.length ? '<h2 class="h5">Meine Bewerbungen</h2>' + data.mine.map(entry => entryCard(entry, false)).join('') : ''}
            ${available.length ? '<h2 class="h5">Offene Bewerbungsformulare</h2>' + available.map(applicationForm).join('')
                : emptyState({ icon: 'clipboard', title: 'Keine weiteren offenen Formulare', text: 'Neue Bewerbungszeiträume erscheinen hier.' })}`;
        if (focus) (field(focus) || field('heading')).focus();
    }
    async function change(action) {
        if (busy) return;
        busy = true;
        const root = current;
        try {
            const focus = await action();
            if (focus && root === current) await draw(root, focus);
        } catch (error) {
            if (root === current) showToast(error.message, 'danger');
        } finally { busy = false; }
    }

    ui.actions.register({
        editForm(button) {
            field('editor').innerHTML = editor(data.managed.find(entry => entry.id === button.dataset.id));
            field('title').focus();
        },
        addField() {
            if (field('fields').children.length >= 12) return showToast('Höchstens zwölf Felder sind möglich.', 'warning');
            field('fields').insertAdjacentHTML('beforeend', fieldRow(defaultField()));
            field('fields').lastElementChild.querySelector('[data-field-label]').focus();
        },
        removeField(button) {
            if (field('fields').children.length === 1) return showToast('Ein Feld muss erhalten bleiben.', 'warning');
            button.closest('[data-application-field]').remove();
            field('add').focus();
        },
        saveForm() {
            const form = field('form');
            if (Array.from(form.querySelectorAll('[required]')).some(node => !node.reportValidity())) return;
            const fields = Array.from(field('fields').children).map(row => ({
                label: row.querySelector('[data-field-label]').value, type: row.querySelector('[data-field-type]').value,
                required: row.querySelector('[data-field-required]').checked
            }));
            const payload = { title: field('title').value, start: field('start').value, end: field('end').value,
                fields, reviewerRole: field('role').value, version: Number(form.dataset.version) };
            return change(async () => {
                const result = form.dataset.id ? await ui.api.put('/forms/' + encodeURIComponent(form.dataset.id), payload)
                    : await ui.api.post('/forms', payload);
                return 'edit-' + result.id;
            });
        },
        apply(button) {
            const section = button.closest('[data-apply]');
            const form = data.forms.find(value => value.id === section.dataset.apply);
            const nodes = Array.from(section.querySelectorAll('[data-answer]'));
            if (nodes.some(node => !node.reportValidity())) return;
            const answers = Object.fromEntries(form.fields.map(({ label, type }, index) =>
                [label, type === 'checkbox' ? nodes[index].checked : nodes[index].value]));
            return change(async () => {
                const { id } = await ui.api.post('/forms/' + encodeURIComponent(form.id) + '/apply', { version: form.version, answers });
                return 'withdraw-' + id;
            });
        },
        step(button) {
            const { entry, revision } = button.closest('[data-entry]').dataset;
            const status = button.dataset.status;
            const note = field('note-' + entry)?.value;
            const feedback = field('feedback-' + entry)?.value;
            return change(async () => {
                if (status === 'withdrawn' && !await showConfirmDialog('Diese Bewerbung zurückziehen?', 'Zurückziehen')) return;
                await ui.api.put('/entries/' + encodeURIComponent(entry), { status, revision: Number(revision), note, feedback });
                return (status === 'reviewing' ? 'feedback-' : 'delete-') + entry;
            });
        },
        erase(button) {
            const { entry } = button.closest('[data-entry]').dataset;
            return change(async () => {
                if (!await showConfirmDialog('Diese Bewerbung mitsamt Antworten, Notizen und Rückmeldung dauerhaft löschen?', 'Löschen', { danger: true })) return;
                await ui.api.delete('/entries/' + encodeURIComponent(entry));
                return 'heading';
            });
        }
    });
    ui.addPage({
        access: 'member', title: 'Bewerbungen',
        async render(container) {
            container.innerHTML = '<div id="application-root"></div>';
            current = field('root');
            await draw(current);
        },
        leave() { current = data = null; }
    });
}
