/** Single-event operations for delegated staff. The admin router keeps its own gate. */
const express = require('express');
const { db, doc, collection, getDocs, getDoc, addDoc, updateDoc } = require('../firebaseAdmin');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { checkEventFields, validateRegStatus } = require('../middleware/validators');
const { getEffectivePermissions } = require('../utils/permissions');
const { eventAccess, resolvedEventAccess } = require('../utils/eventAccess');
const { addAuditLog, loadEventRegistrations } = require('../utils/eventUtils');
const { withEventLock } = require('../utils/eventLock');
const { buildNewEvent } = require('../utils/adminActions');
const { changeRegistrationStatus } = require('../utils/registrationStatus');
const { emitEventSaved, emitEventCreated } = require('../plugin-sdk/coreHooks');
const { withGameCreation } = require('../plugin-sdk/gameSources');
const { mergeReminderHours } = require('../utils/reminders');
const { notifyRegistrationsChanged } = require('../utils/announcementRefresh');

const router = express.Router();
const EDIT_FIELDS = ['title', 'description', 'startDate', 'endDate', 'category', 'program'];
const noAccess = res => res.status(403).json({ error: 'Keine Berechtigung für diese Veranstaltung.' });

router.use(requireAuth);
router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

function shape(id, data, rights) {
    return { id, title: data.title, startDate: data.startDate, status: data.status, rights };
}

function editableEvent(id, event, rights) {
    return {
        ...shape(id, event, rights), description: event.description || '', endDate: event.endDate || '',
        category: event.category || '', series: Boolean(event.seriesId), program: event.program || [],
        ...(rights.assign ? { coOrganizers: event.coOrganizers || [] } : {})
    };
}

// Resolve the grant on the requested document every time. Call inside the
// event lock for writes, before loading dependent registrations for reads.
async function managedEvent(req, res, right) {
    const id = req.params.id;
    const ref = doc(db, 'events', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
        res.status(404).json({ error: 'Veranstaltung nicht gefunden.' });
        return null;
    }
    const event = snap.data();
    const rights = await eventAccess(req.session.user, event);
    if (right ? !rights[right] : !(rights.edit || rights.registrations)) {
        noAccess(res);
        return null;
    }
    return { id, ref, event, rights };
}

async function checkedFields(body, previous, canPublish) {
    const allowed = canPublish ? [...EDIT_FIELDS, 'status'] : EDIT_FIELDS;
    if (!body || Array.isArray(body) || typeof body !== 'object'
        || Object.keys(body).some(key => !allowed.includes(key))) return { denied: true };
    if (Object.entries(body).some(([key, value]) => key !== 'program' && typeof value !== 'string')) {
        return { error: 'Bitte verwende gültige Texte und Datumswerte.' };
    }
    if ('status' in body && (!['draft', 'active'].includes(body.status)
        || (previous.status === 'active' && body.status !== 'active'))) return { denied: true };
    const fields = { ...body };
    if ('title' in fields) fields.title = fields.title.trim();
    if (fields.category?.length > 100) return { error: 'Die Kategorie darf höchstens 100 Zeichen lang sein.' };
    for (const key of ['startDate', 'endDate']) {
        if (!fields[key]) continue;
        const value = new Date(fields[key]);
        if (!Number.isFinite(value.getTime())) return { error: 'Bitte prüfe Beginn und Ende.' };
        fields[key] = value.toISOString();
    }
    const errors = await checkEventFields({ ...previous, ...fields });
    return errors.length ? { error: errors.join(' ') } : { fields };
}

router.get('/', async (req, res) => {
    try {
        const user = { ...req.session.user, permissions: await getEffectivePermissions(req.session.user) };
        const events = [];
        const snap = await getDocs(collection(db, 'events'));
        for (const date of snap.docs) {
            const event = date.data();
            const rights = resolvedEventAccess(user, event);
            if (rights.edit || rights.registrations) events.push(shape(date.id, event, rights));
        }
        events.sort((a, b) => String(a.startDate || '').localeCompare(b.startDate || ''));
        res.json({ events, canCreate: user.permissions.includes('events.manage') });
    } catch (error) {
        console.error('Event management list failed:', error);
        res.status(500).json({ error: 'Veranstaltungen konnten nicht geladen werden.' });
    }
});

router.post('/', requirePermission('events.manage'), async (req, res) => {
    try {
        let fields = req.body;
        if (fields.pluginOrigin !== undefined) {
            if (fields.pluginOrigin?.plugin !== 'spielesuche') return noAccess(res);
            fields = { ...fields };
            delete fields.pluginOrigin;
        }
        const checked = await checkedFields(fields, { status: 'draft' }, true);
        if (checked.denied) return noAccess(res);
        if (checked.error) return res.status(400).json({ error: checked.error });
        const actor = req.session.user.id;
        const event = buildNewEvent({ status: 'draft', description: '', ...checked.fields }, actor);
        await withGameCreation(req, res, async draft => {
            if (draft) {
                event.origin = { plugin: 'spielesuche', ref: draft.ref };
                event.maxParticipants = draft.prefill.maxParticipants;
                event.bannerUrl = draft.prefill.bannerUrl;
            }
            const ref = await addDoc(collection(db, 'events'), event);
            await addAuditLog('CREATE_EVENT', actor, 'Created event through event management', ref.id);
            emitEventCreated(ref.id, event);
            res.json({ id: ref.id });
        });
    } catch (error) {
        console.error('Delegated event creation failed:', error);
        res.status(500).json({ error: 'Die Veranstaltung konnte nicht angelegt werden.' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const target = await managedEvent(req, res);
        if (!target) return;
        res.json(editableEvent(target.id, target.event, target.rights));
    } catch (error) {
        console.error('Event management read failed:', error);
        res.status(500).json({ error: 'Veranstaltung konnte nicht geladen werden.' });
    }
});

router.put('/:id', async (req, res) => {
    try {
        const saved = await withEventLock(req.params.id, async () => {
            const target = await managedEvent(req, res, 'edit');
            if (!target) return;
            const { id, event, ref, rights } = target;
            const checked = await checkedFields(req.body, event, rights.publish);
            if (checked.denied) { noAccess(res); return; }
            if (checked.error) { res.status(400).json({ error: checked.error }); return; }
            const updates = { ...checked.fields, ...require('../utils/eventPublication').publicationChanges(event, checked.fields),
                updatedAt: new Date().toISOString() };
            if (updates.startDate && updates.startDate !== event.startDate) {
                updates.reminderHours = mergeReminderHours(event.reminderHours, event, updates.startDate);
                updates.eventStartNotificationSent = false;
            }
            await updateDoc(ref, updates);
            await addAuditLog('UPDATE_EVENT', req.session.user.id, 'Edited this date only through event management', id);
            emitEventSaved(id, event, updates);
            return editableEvent(id, { ...event, ...updates }, rights);
        });
        if (!saved) return;
        notifyRegistrationsChanged(saved.id);
        res.json(saved);
    } catch (error) {
        console.error('Single event edit failed:', error);
        res.status(500).json({ error: 'Veranstaltung konnte nicht gespeichert werden.' });
    }
});

router.get('/:id/registrations', async (req, res) => {
    try {
        const target = await managedEvent(req, res, 'registrations');
        if (!target) return;
        const rows = await loadEventRegistrations(target.id);
        res.json({ registrations: rows.map(row => ({ id: row.id, name: row.userName || 'Mitglied', status: row.status })) });
    } catch (error) {
        console.error('Scoped registrations read failed:', error);
        res.status(500).json({ error: 'Anmeldungen konnten nicht geladen werden.' });
    }
});

router.put('/:id/registrations/:registrationId', validateRegStatus, async (req, res) => {
    try {
        const target = await managedEvent(req, res, 'registrations');
        if (!target) return;
        const { expectStatus } = req.body;
        if (Object.keys(req.body).some(key => !['status', 'expectStatus'].includes(key)) ||
            (expectStatus !== undefined && !['pending', 'offered'].includes(expectStatus))) return noAccess(res);
        const registrationId = req.params.registrationId;
        const result = await changeRegistrationStatus({
            registrationId, status: req.body.status, actor: req.session.user, expectedEventId: target.id, expectStatus
        });
        if (!result.ok) {
            if (result.code === 'forbidden') return noAccess(res);
            if (result.code === 'already_decided') return res.status(409).json({ error: 'Diese Anmeldung wurde bereits bearbeitet.' });
            if (result.code === 'ineligible') return res.status(409).json({ error: result.error });
            return res.status(404).json({ error: 'Anmeldung nicht gefunden.' });
        }
        await addAuditLog('MANAGE_EVENT_REGISTRATION', req.session.user.id, `Registration ${registrationId}: ${result.status}`, target.id);
        res.json({ id: registrationId, status: result.status, warning: result.warning });
    } catch (error) {
        console.error('Scoped registration edit failed:', error);
        res.status(500).json({ error: 'Anmeldung konnte nicht geändert werden.' });
    }
});

require('./eventTeams').mountTeams(router, managedEvent);
require('./eventAttendance').mountAttendance(router, managedEvent);
require('./eventReports').mountReports(router, managedEvent);

module.exports = router;
