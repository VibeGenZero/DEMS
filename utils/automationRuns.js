/** One scheduler in the DEMS process. Claim before dispatch, never replay an uncertain effect. */
const { createHash } = require('node:crypto');
const { db, doc, getDoc, setDoc, collection, getDocs, query, where } = require('../firebaseAdmin');
const { createKeyedLock } = require('./keyedLock');
const { eventEndTime } = require('./eventListing');
const { trackedEventIds } = require('./memberOverview');
const { toParticipations } = require('./participations');
const { addAuditLog } = require('./eventUtils');
const { checkedRule, checks, triggered, allowedAction, RuleError } = require('./automationRules');
const { actionCatalog, authority, executeAction } = require('./automationActions');

const withRuleLock = createKeyedLock();
const HOUR = 3600000;
const MAX_ATTEMPTS = 3;
let checking = false;
let timer;

async function buildFacts(now) {
    const [events, registrations] = await Promise.all([
        getDocs(collection(db, 'events')),
        getDocs(query(collection(db, 'registrations'), where('status', '==', 'accepted')))
    ]);
    const dates = new Map(events.docs.map(row => [row.id, row.data()]));
    const rows = registrations.docs.map(row => ({ ...row.data(), id: row.id }));
    const tracked = trackedEventIds(dates, rows);
    const byDate = new Map();
    for (const person of toParticipations(rows)) {
        if (!person.userId) continue;
        if (!byDate.has(person.eventId)) byDate.set(person.eventId, new Map());
        byDate.get(person.eventId).set(person.userId, person);
    }
    const ordered = [...dates].map(([id, event]) => ({ id, event, end: eventEndTime(event) }))
        .filter(row => row.end && ['active', 'archived'].includes(row.event.status))
        .sort((a, b) => a.end - b.end || a.id.localeCompare(b.id));
    const total = new Map();
    const facts = [];
    for (const { id, event, end } of ordered) {
        const people = [...(byDate.get(id)?.values() || [])];
        const ended = end <= now;
        const remainingHours = Math.max(0, (Date.parse(event.startDate) - now.getTime()) / HOUR);
        const row = { id, event, now, people, accepted: people.length, completed: 0, ended, remainingHours, end };
        if (ended) {
            for (const person of people) {
                if (tracked.has(id) && person.checkedIn !== true) continue;
                const count = (total.get(person.userId) || 0) + 1;
                total.set(person.userId, count);
                if (now - end < 24 * HOUR) facts.push({ ...row, userId: person.userId, completed: count });
            }
        }
        if (ended ? now - end < 24 * HOUR : event.status === 'active' && remainingHours > 0) facts.push(row);
    }
    return facts;
}

function runRef(ruleId, trigger, target) {
    const identity = [ruleId, trigger.kind, trigger.hours || trigger.count || 0, target];
    return doc(db, 'automationRuns', createHash('sha256').update(JSON.stringify(identity)).digest('hex'));
}

async function invalidRule(id, version, now) {
    const ref = runRef(id, { kind: 'invalid' }, version);
    if ((await getDoc(ref)).exists()) return;
    await setDoc(ref, { ruleId: id, version, state: 'failed', attempts: 1, updatedAt: now.toISOString(),
        steps: [{ kind: 'rule', state: 'failed', message: 'Die Regel oder eine Bedingung ist ungültig.' }] });
}

async function dispatch(record, rule, facts, bot, host) {
    const { id, version, updatedBy } = record;
    const ref = runRef(id, rule.trigger, facts.userId || facts.id);
    const previous = (await getDoc(ref)).data();
    const updatedAt = facts.now.toISOString();
    if (previous?.state === 'running') {
        // The last process did not confirm delivery. Do not retry automatically.
        await setDoc(ref, { ...previous, state: 'failed', updatedAt,
            steps: previous.steps.map(step => step.state === 'running' ?
                { ...step, state: 'failed', message: 'Ergebnis nach Neustart unbekannt.' } : step) });
        return;
    }
    if (previous && (previous.state !== 'retry' || previous.version !== version)) return;
    const run = { ruleId: id, version, eventId: facts.id, updatedAt, attempts: (previous?.attempts || 0) + 1,
        state: 'skipped', steps: rule.actions.map(row => ({ kind: row.kind, state: 'skipped' })) };
    if (!checks(rule, facts).matches) return setDoc(ref, run);
    const access = await authority(bot, updatedBy).catch(() => 'offline');
    if (access !== 'allowed') {
        run.state = access === 'offline' && run.attempts < MAX_ATTEMPTS ? 'retry' : 'failed';
        run.steps = run.steps.map(step => ({ ...step, state: run.state, message: access === 'offline' ?
            'Bot nicht erreichbar.' : 'Administratorrecht fehlt.' }));
        await setDoc(ref, run);
        return;
    }

    const catalog = await actionCatalog(bot, host);
    run.state = 'running';
    for (const [index, raw] of rule.actions.entries()) {
        const step = run.steps[index];
        step.state = 'running';
        await setDoc(ref, run);
        try {
            const action = allowedAction(raw, index, catalog, host);
            step.state = await executeAction(action, facts, bot, host);
            if (step.state === 'failed') step.message = 'Aktion fehlgeschlagen. Prüfe Erreichbarkeit und Rechte.';
        } catch (error) {
            step.state = 'failed';
            step.message = error instanceof RuleError ? error.message : 'Aktion fehlgeschlagen.';
        }
        await setDoc(ref, run);
    }
    run.state = run.steps.some(row => row.state === 'failed') ? 'failed' :
        run.steps.some(row => row.state === 'done') ? 'done' : 'skipped';
    await setDoc(ref, run);
    await addAuditLog('AUTOMATION_RUN', updatedBy, { version, count: run.steps.length }, id);
}

async function evaluateRecord(snapshot, facts, now, bot, host) {
    const record = (await getDoc(snapshot.ref)).data();
    if (!record?.active || snapshot.data().version !== record.version) return;
    let rule;
    try {
        rule = checkedRule(record.rule);
    } catch {
        return invalidRule(snapshot.id, record.version, now);
    }
    for (const row of facts) {
        if (rule.eventId && row.id !== rule.eventId) continue;
        if (Boolean(row.userId) !== (rule.trigger.kind === 'completed')) continue;
        if (row.ended && row.end.getTime() < Date.parse(record.activatedAt)) continue;
        if (!triggered(rule.trigger, row)) continue;
        await dispatch({ ...record, id: snapshot.id }, rule, row, bot, host);
    }
}

async function checkAutomations({ now = new Date(), bot = require('../bot'), host = require('../plugin-sdk').pluginHost() } = {}) {
    if (checking) return;
    checking = true;
    try {
        const rules = await getDocs(query(collection(db, 'automationRules'), where('active', '==', true)));
        if (!rules.size) return;
        const facts = await buildFacts(now);
        for (const row of rules.docs) {
            try {
                await withRuleLock(row.id, () => evaluateRecord(row, facts, now, bot, host));
            } catch {
                console.error('Automation evaluation failed.');
            }
        }
    } finally { checking = false; }
}

function startAutomations() {
    if (timer) return;
    const tick = () => checkAutomations().catch(() => console.error('Automation scheduler failed.'));
    tick();
    timer = setInterval(tick, 60000);
    timer.unref();
}
function stopAutomations() { clearInterval(timer); timer = null; }

module.exports = { checkAutomations, withRuleLock, startAutomations, stopAutomations };
