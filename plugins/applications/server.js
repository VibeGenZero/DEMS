const { randomUUID } = require('node:crypto');

const statusText = {
    submitted: 'Eingereicht', reviewing: 'In Prüfung', withdrawn: 'Zurückgezogen',
    accepted: 'Angenommen', rejected: 'Abgelehnt'
};
const closed = status => ['withdrawn', 'accepted', 'rejected'].includes(status);
const timestamp = () => new Date(Date.now()).toISOString();
const open = (form, now) => form.start <= now && now < form.end;
const isReviewer = (entry, user) => entry.userId !== user.id && entry.status !== 'withdrawn'
    && (entry.reviewerRole ? user.roles.includes(entry.reviewerRole) : user.isAdmin === true);

/** Only the assigned reviewers see applicant names and private notes. */
function project(entry, review = false) {
    const { id, formId, title, version, fields, answers, status, revision, createdAt, feedback } = entry;
    return { id, formId, title, version, fields, answers, status, revision, createdAt, feedback,
        ...(review && { note: entry.note, applicant: entry.applicant }) };
}

function register(ctx) {
    // DEMS runs one process. Serialize read/check/write and reject stale revisions from other tabs.
    let pending = Promise.resolve();
    function serialize(work) {
        const result = pending.then(work);
        pending = result.catch(() => {});
        return result;
    }

    async function latest() {
        const result = new Map();
        for (const form of await ctx.data.list('forms')) {
            if ((result.get(form.formId)?.version || 0) < form.version) result.set(form.formId, form);
        }
        return result;
    }

    async function overview({ user }) {
        const [forms, entries] = await Promise.all([latest(), ctx.data.list('entries')]);
        const now = timestamp();
        const all = [...forms.values()];
        const list = all.filter(form => open(form, now)).map(({ formId, title, version, start, end, fields }) =>
            ({ id: formId, title, version, start, end, fields }));
        entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return {
            zone: ctx.calendar.zone(), forms: list,
            mine: entries.filter(entry => entry.userId === user.id).map(entry => project(entry)),
            review: entries.filter(entry => isReviewer(entry, user)).map(entry => project(entry, true)),
            ...(user.isAdmin && {
                managed: all.map(({ formId, title, version, start, end, fields, reviewerRole }) =>
                    ({ id: formId, title, version, start, end, fields, reviewerRole })),
                roles: await ctx.discord.roleOptions()
            })
        };
    }

    async function save({ user, body, params }) {
        const formId = params.id || randomUUID();
        const current = params.id && (await latest()).get(formId);
        if (params.id && !current) throw ctx.httpError(404, 'Formular nicht gefunden.');
        if (current && body.version !== current.version) throw ctx.httpError(409, 'Das Formular wurde inzwischen geändert.');
        const title = typeof body.title === 'string' ? body.title.trim() : '';
        if (!title || title.length > 100) throw ctx.httpError(400, 'Bitte gib einen Titel mit höchstens 100 Zeichen ein.');
        const start = ctx.calendar.fromLocal(body.start);
        const end = ctx.calendar.fromLocal(body.end);
        if (!start || !end || start >= end) throw ctx.httpError(400, 'Bitte prüfe den Bewerbungszeitraum.');
        const reviewerRole = body.reviewerRole ?? '';
        if (reviewerRole !== '' && !(await ctx.discord.roleOptions()).some(role => role.id === reviewerRole)) {
            throw ctx.httpError(400, 'Bitte wähle eine gültige Prüferrolle.');
        }
        const { fields } = ctx.forms.validate(body.fields);
        const version = (current?.version || 0) + 1;
        await ctx.data.set('forms', formId + '-' + version, { formId, title, version, fields, start, end, reviewerRole });
        await ctx.audit('form.saved', user.id, 'Bewerbungsformular gespeichert, Version ' + version, formId);
        return { id: formId, version };
    }

    async function notify(entry) {
        try {
            await ctx.notifications.send({
                userId: entry.userId, sourceId: entry.id, eventKey: entry.status,
                message: 'Bewerbungsstatus: ' + statusText[entry.status] + '.', target: { type: 'plugin' }
            });
        } catch {
            // The mutation has already succeeded. Do not retry or put personal details into logs.
            ctx.log.warn('Die Statusmeldung konnte nicht zugestellt werden.');
        }
    }

    async function apply({ user, body, params }) {
        const form = (await latest()).get(params.id);
        if (!form) throw ctx.httpError(404, 'Formular nicht gefunden.');
        if (!open(form, timestamp())) throw ctx.httpError(409, 'Bewerbungen sind derzeit geschlossen.');
        if (form.version !== body.version) throw ctx.httpError(409, 'Bitte lade das geänderte Formular neu.');
        const { answers } = ctx.forms.validate(form.fields, body.answers ?? null);
        const previous = await ctx.data.where('entries', 'userId', '==', user.id);
        if (previous.some(entry => entry.formId === form.formId && !closed(entry.status))) {
            throw ctx.httpError(409, 'Du hast für dieses Formular bereits eine offene Bewerbung.');
        }
        // Keep both the original labels and the original review scope when a later version is saved.
        const { formId, title, version, fields, reviewerRole } = form;
        const entry = await ctx.data.add('entries', {
            userId: user.id, applicant: user.name || '', formId, title, version, fields, reviewerRole, answers,
            status: 'submitted', revision: 1, createdAt: timestamp(), note: '', feedback: ''
        });
        await notify(entry);
        return { id: entry.id };
    }

    async function change({ user, body, params }) {
        const entry = await ctx.data.get('entries', params.id);
        if (!entry) throw ctx.httpError(404, 'Bewerbung nicht gefunden.');
        const { status, revision } = body;
        const withdrawal = status === 'withdrawn';
        if (withdrawal ? user.id !== entry.userId : !isReviewer(entry, user)) {
            throw ctx.httpError(403, 'Du darfst diese Bewerbung nicht bearbeiten.');
        }
        if (entry.revision !== revision || closed(entry.status))
            throw ctx.httpError(409, 'Diese Bewerbung wurde bereits bearbeitet. Bitte lade die Seite neu.');
        const patch = { status, revision: revision + 1, updatedAt: timestamp() };
        if (!withdrawal) {
            const allowed = entry.status === 'submitted' ? ['reviewing'] : ['accepted', 'rejected'];
            if (!allowed.includes(status)) throw ctx.httpError(409, 'Dieser Schritt ist derzeit nicht möglich.');
            const note = body.note ?? entry.note;
            const feedback = body.feedback ?? '';
            if ([note, feedback].some(text => typeof text !== 'string' || text.length > 2000)) {
                throw ctx.httpError(400, 'Notiz und Rückmeldung dürfen jeweils höchstens 2.000 Zeichen lang sein.');
            }
            patch.note = note.trim();
            if (closed(status)) patch.feedback = feedback.trim();
        }
        const saved = await ctx.data.update('entries', entry.id, patch);
        if (!withdrawal) await ctx.audit('entry.reviewed', user.id, 'Bewerbung: ' + statusText[status], entry.id);
        await notify(saved);
        return { status, revision: saved.revision };
    }

    async function erase({ user, params }) {
        const entry = await ctx.data.get('entries', params.id);
        if (!entry) throw ctx.httpError(404, 'Bewerbung nicht gefunden.');
        if (user.id !== entry.userId && !isReviewer(entry, user)) throw ctx.httpError(403, 'Du darfst diese Bewerbung nicht löschen.');
        if (!closed(entry.status)) throw ctx.httpError(409, 'Nur abgeschlossene Bewerbungen können gelöscht werden.');
        await ctx.data.delete('entries', entry.id);
        if (user.id !== entry.userId) await ctx.audit('entry.deleted', user.id, 'Abgeschlossene Bewerbung gelöscht', entry.id);
        return { ok: true };
    }

    ctx.surfaces.navigation({ id: 'apply', access: 'member', title: 'Bewerbungen', icon: 'bi-clipboard' });
    ctx.routes.get('/overview', { access: 'member' }, overview);
    ctx.routes.post('/forms', { access: 'admin' }, input => serialize(() => save(input)));
    ctx.routes.put('/forms/:id', { access: 'admin' }, input => serialize(() => save(input)));
    ctx.routes.post('/forms/:id/apply', { access: 'member' }, input => serialize(() => apply(input)));
    ctx.routes.put('/entries/:id', { access: 'member' }, input => serialize(() => change(input)));
    ctx.routes.delete('/entries/:id', { access: 'member' }, input => serialize(() => erase(input)));
}
module.exports = { register };
