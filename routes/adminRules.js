/** Mounted after requireAuth and requireAdmin. Edits always return to the paused state. */
const { randomUUID } = require('node:crypto');
const router = require('express').Router();
const { db, doc, collection, getDocs, getDoc, setDoc, deleteDoc } = require('../firebaseAdmin');
const { pluginHost } = require('../plugin-sdk');
const { addAuditLog } = require('../utils/eventUtils');
const { checkActions, RuleError, ruleTemplates, sampleRule, fields, ensure } = require('../utils/automationRules');
const { actionCatalog, authority } = require('../utils/automationActions');
const { withRuleLock } = require('../utils/automationRuns');
const bot = require('../bot');

const ruleRef = id => doc(db, 'automationRules', id);
function failed(res, error) {
    if (error instanceof RuleError) return res.status(error.status).json({ error: error.message, field: error.field });
    return res.status(500).json({ error: 'Die Automatisierung ist gerade nicht verfügbar.' });
}

async function currentRule(id, version) {
    const current = (await getDoc(ruleRef(id))).data();
    if (!current) throw new RuleError('Diese Regel wurde entfernt.', 'rule', 404);
    if (current.version !== version) throw new RuleError('Diese Regel wurde inzwischen geändert. Lade die Liste neu.', 'version', 409);
    return current;
}

async function verify(input) {
    const host = pluginHost();
    const rule = checkActions(input, await actionCatalog(bot, host), host);
    if (rule.eventId) {
        const event = (await getDoc(doc(db, 'events', rule.eventId))).data();
        ensure(event && ['active', 'draft'].includes(event.status), 'eventId', 'Dieser Termin ist nicht mehr verfügbar.');
    }
    return rule;
}

async function save(id, before, rule, by, active = false) {
    const updatedAt = new Date().toISOString();
    const version = (before?.version || 0) + 1;
    const record = { version, rule, active, updatedBy: by, updatedAt, activatedAt: active ? updatedAt : null };
    await setDoc(ruleRef(id), record);
    await addAuditLog(active ? 'ACTIVATE_AUTOMATION' : 'SAVE_AUTOMATION', by, { version }, id);
    return { ...record, id };
}

router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/', async (req, res) => {
    try {
        const [catalog, events, records, runs] = await Promise.all([
            actionCatalog(bot, pluginHost()), getDocs(collection(db, 'events')),
            getDocs(collection(db, 'automationRules')), getDocs(collection(db, 'automationRuns'))
        ]);
        catalog.events = events.docs.filter(row => ['active', 'draft'].includes(row.data().status))
            .map(row => ({ id: row.id, title: row.data().title }));
        const histories = new Map();
        for (const snapshot of runs.docs) {
            const run = snapshot.data();
            if (!histories.has(run.ruleId)) histories.set(run.ruleId, []);
            histories.get(run.ruleId).push(run);
        }
        const rules = records.docs.map(snapshot => {
            const history = (histories.get(snapshot.id) || [])
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 10);
            return { ...snapshot.data(), id: snapshot.id, history };
        }).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        res.json({ catalog, templates: ruleTemplates(catalog), rules });
    } catch (error) { failed(res, error); }
});

router.post('/test', async (req, res) => {
    try {
        fields(req.body, ['rule', 'example']);
        const host = pluginHost();
        const catalog = await actionCatalog(bot, host);
        res.json(sampleRule(req.body.rule, req.body.example, catalog, host));
    } catch (error) { failed(res, error); }
});

router.post('/', async (req, res) => {
    try {
        fields(req.body, ['rule']);
        const rule = await verify(req.body.rule);
        res.status(201).json(await save(randomUUID(), null, rule, req.session.user.id));
    } catch (error) { failed(res, error); }
});

router.put('/:id', async (req, res) => {
    try {
        fields(req.body, ['rule', 'version']);
        const id = req.params.id;
        const result = await withRuleLock(id, async () => {
            const before = await currentRule(id, req.body.version);
            return save(id, before, await verify(req.body.rule), req.session.user.id);
        });
        res.json(result);
    } catch (error) { failed(res, error); }
});

router.post('/:id/state', async (req, res) => {
    try {
        fields(req.body, ['version', 'active', 'confirmed']);
        const { version, active, confirmed } = req.body;
        const { id } = req.params;
        const by = req.session.user.id;
        ensure(typeof active === 'boolean' && (!active || confirmed === true), 'active', 'Bestätige die Aktivierung.');
        const result = await withRuleLock(id, async () => {
            const before = await currentRule(id, version);
            if (active && await authority(bot, by) !== 'allowed') {
                throw new RuleError('Das Administratorrecht konnte nicht bestätigt werden.', 'active', 403);
            }
            return save(id, before, active ? await verify(before.rule) : before.rule, by, active);
        });
        res.json(result);
    } catch (error) { failed(res, error); }
});

router.delete('/:id', async (req, res) => {
    try {
        fields(req.body, ['version']);
        await withRuleLock(req.params.id, async () => {
            const before = await currentRule(req.params.id, req.body.version);
            await deleteDoc(ruleRef(req.params.id));
            await addAuditLog('DELETE_AUTOMATION', req.session.user.id, { version: before.version }, req.params.id);
        });
        res.json({ removed: true });
    } catch (error) { failed(res, error); }
});

module.exports = router;
