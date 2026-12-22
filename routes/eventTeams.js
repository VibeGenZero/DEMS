/** Freeze a proposed assignment server-side so confirmation cannot substitute a roster. */
const { randomUUID } = require('node:crypto');
const { db, doc, getDoc, setDoc } = require('../firebaseAdmin');
const { withEventLock } = require('../utils/eventLock');
const { addAuditLog, loadEventRegistrations } = require('../utils/eventUtils');
const { teamRoster, allocateTeams, AssignmentError } = require('../utils/eventTeams');

const previews = new Map();
const ttl = 15 * 60 * 1000;
const ref = id => doc(db, 'eventTeams', id);

async function rosterFor(target) {
    const rows = await loadEventRegistrations(target.id);
    return teamRoster(rows, target.event.slots || []);
}

function currentAssignment(saved, people) {
    if (!saved) return null;
    const ids = new Set(people.map(row => row.id));
    const teams = saved.teams.map(team => ({ ...team, members: team.members.filter(id => ids.delete(id)) }));
    return { teams, unassigned: [...ids] };
}

function mountTeams(router, managedEvent) {
    const path = '/:id/teams';
    router.get(path, async (req, res) => {
        try {
            const target = await managedEvent(req, res, 'registrations');
            if (!target) return;
            const people = await rosterFor(target);
            const saved = (await getDoc(ref(target.id))).data();
            res.json({ people, assignment: currentAssignment(saved, people) });
        } catch (error) {
            console.error('Team read failed:', error);
            res.status(500).json({ error: 'Teameinteilung konnte nicht geladen werden.' });
        }
    });

    router.post(path + '/preview', async (req, res) => {
        try {
            await withEventLock(req.params.id, async () => {
                const target = await managedEvent(req, res, 'registrations');
                if (!target) return;
                const people = await rosterFor(target);
                const assignment = allocateTeams(people, req.body);
                const user = req.session.user.id;
                const token = randomUUID();
                const saved = (await getDoc(ref(target.id))).data();
                for (const [key, row] of previews) if (row.until <= Date.now()) previews.delete(key);
                previews.set(target.id + ':' + user, {
                    token, assignment, roster: JSON.stringify(people), revision: saved?.revision || '', until: Date.now() + ttl
                });
                await addAuditLog('PREVIEW_EVENT_TEAMS', user, 'Prepared team assignment', target.id);
                res.json({ token, people, ...assignment });
            });
        } catch (error) {
            if (error instanceof AssignmentError) return res.status(400).json({ error: error.message });
            console.error('Team preview failed:', error);
            res.status(500).json({ error: 'Vorschau konnte nicht erstellt werden.' });
        }
    });

    router.post(path + '/confirm', async (req, res) => {
        try {
            await withEventLock(req.params.id, async () => {
                const target = await managedEvent(req, res, 'registrations');
                if (!target) return;
                const user = req.session.user.id;
                const key = target.id + ':' + user;
                const preview = previews.get(key);
                const people = await rosterFor(target);
                const saved = (await getDoc(ref(target.id))).data();
                if (Object.keys(req.body).length !== 1 || !preview || preview.token !== req.body.token
                    || preview.until <= Date.now() || preview.revision !== (saved?.revision || '') || preview.roster !== JSON.stringify(people)) {
                    return res.status(409).json({ error: 'Die Vorschau ist nicht mehr aktuell. Bitte erstelle eine neue Vorschau.' });
                }
                await setDoc(ref(target.id), { teams: preview.assignment.teams, revision: randomUUID(), updatedAt: new Date().toISOString() });
                previews.delete(key);
                await addAuditLog('CONFIRM_EVENT_TEAMS', user, 'Confirmed team assignment', target.id);
                res.json(preview.assignment);
            });
        } catch (error) {
            console.error('Team confirmation failed:', error);
            res.status(500).json({ error: 'Teameinteilung konnte nicht gespeichert werden.' });
        }
    });
}

module.exports = { mountTeams };
