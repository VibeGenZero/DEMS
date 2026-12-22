/** Draft publication is independent of Discord availability. Claim delivery before sending. */
const { randomUUID } = require('node:crypto');
const { db, doc, collection, query, where, getDoc, getDocs, updateDoc } = require('../firebaseAdmin');
const { withEventLock } = require('./eventLock');
const { checkEventFields } = require('../middleware/validators');
const { addAuditLog } = require('./eventUtils');
const { isHiddenEvent } = require('./eventListing');

class PublicationError extends Error {}

function schedulePublication(event, input, actor, now = new Date()) {
    if (!input || typeof input !== 'object' || Object.keys(input).some(key => !['at', 'timeZone', 'announce', 'channelId'].includes(key))) {
        throw new PublicationError('Prüfe die geplante Freigabe.');
    }
    const { at, timeZone, announce, channelId } = input;
    if (isHiddenEvent(event)) throw new PublicationError('Eine Veröffentlichung ist für private Events nicht möglich.');
    if (event.status !== 'draft' || !event.title?.trim() || !Number.isFinite(Date.parse(event.startDate))) {
        throw new PublicationError('Nur Entwürfe mit Titel und Startdatum können geplant werden.');
    }
    if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 80) throw new PublicationError('Die Zeitzone fehlt.');
    try { new Intl.DateTimeFormat('de-DE', { timeZone }); }
    catch { throw new PublicationError('Die Zeitzone ist ungültig.'); }
    const release = Date.parse(at);
    if (typeof at !== 'string' || !/Z$/.test(at) || !Number.isFinite(release)
        || new Date(release).toISOString().slice(0, 19) !== at.slice(0, 19)
        || release <= now.getTime() || release >= Date.parse(event.startDate)) {
        throw new PublicationError('Die Freigabe muss in der Zukunft und vor dem Eventbeginn liegen.');
    }
    if (typeof announce !== 'boolean' || (announce && (typeof channelId !== 'string' || !/^\d{17,20}$/.test(channelId)))
        || (!announce && channelId)) throw new PublicationError('Wähle für eine Ankündigung einen Textkanal.');
    return { id: randomUUID(), at: new Date(release).toISOString(), timeZone, channelId: channelId || '', announce, actor, state: 'scheduled' };
}

async function preparePublication(req, res, next) {
    try {
        if (req.body.publication != null) {
            const plan = schedulePublication(req.body, req.body.publication, req.session.user.id);
            if (plan.announce) {
                const channels = await require('../bot').getGuildChannels(process.env.DISCORD_GUILD_ID);
                if (!channels.some(item => item.id === plan.channelId && item.type === 'text')) {
                    throw new PublicationError('Der Zielkanal ist nicht erreichbar. Prüfe Bot und Kanalrechte.');
                }
            }
            req.body.publication = plan;
        }
        next();
    } catch (error) {
        if (error instanceof PublicationError) return res.status(400).json({ error: error.message });
        console.error('Publication plan failed:', error);
        res.status(500).json({ error: 'Freigabe konnte nicht geplant werden.' });
    }
}

function cancelPublication(event) {
    return event.publication?.state === 'scheduled'
        ? { publication: { ...event.publication, state: 'cancelled' } } : {};
}

function publicationChanges(event, fields) {
    if (fields.publication?.state === 'scheduled') return { publication: fields.publication, releaseDelivery: null };
    if (fields.publication === null || (fields.status && fields.status !== 'draft')
        || (fields.startDate !== undefined && !(Date.parse(fields.startDate) > Date.parse(event.publication?.at)))) {
        return cancelPublication(event);
    }
    return {};
}

async function processPublication(eventId, { now, announce, recover = false } = {}) {
    const { publishDraftLocked, announceEvent } = require('./adminActions');
    return withEventLock(eventId, async () => {
        const ref = doc(db, 'events', eventId);
        const event = (await getDoc(ref)).data();
        if (!event) return;
        const clock = now || new Date();
        const plan = event.publication;
        if (recover && event.releaseDelivery?.state === 'sending') {
            await updateDoc(ref, { releaseDelivery: { ...event.releaseDelivery, state: 'unknown' } });
            await addAuditLog('EVENT_RELEASE_UNKNOWN', plan?.actor || 'system', 'Interrupted announcement, no retry', eventId);
        }
        if (plan?.state !== 'scheduled' || event.status !== 'draft' || !(Date.parse(plan.at) <= clock.getTime())) return;
        if (isHiddenEvent(event) || !(Date.parse(event.startDate) > clock.getTime()) || (await checkEventFields({ ...event, status: 'active' })).length) {
            await updateDoc(ref, { publication: { ...plan, state: 'missed' } });
            await addAuditLog('EVENT_RELEASE_MISSED', plan.actor, 'Draft no longer ready for publication', eventId);
            return;
        }
        const result = await publishDraftLocked(eventId, plan.actor, { via: 'schedule', plan });
        if (!result.ok || !plan.announce) return;
        let delivery;
        try {
            const response = await (announce || announceEvent)(eventId, plan.actor, { via: 'schedule', channelId: plan.channelId });
            delivery = response.ok ? { state: 'sent', messageId: response.sent.messageId } : { state: 'failed' };
        } catch {
            delivery = { state: 'unknown' };
        }
        await updateDoc(ref, { releaseDelivery: { ...delivery, planId: plan.id, attemptedAt: clock.toISOString() } });
        await addAuditLog('EVENT_RELEASE_DELIVERY', plan.actor, 'Delivery ' + delivery.state, eventId);
    });
}

async function runPublications(options = {}) {
    const ref = collection(db, 'events');
    const rows = await getDocs(options.recover ? ref : query(ref, where('status', '==', 'draft')));
    for (const row of rows.docs) {
        const event = row.data();
        if (!(options.recover && event.releaseDelivery?.state === 'sending')
            && !(event.publication?.state === 'scheduled' && Date.parse(event.publication.at) <= (options.now?.getTime() ?? Date.now()))) continue;
        try { await processPublication(row.id, options); }
        catch (error) { console.error('Scheduled publication error:', row.id, error.message); }
    }
}

let generation = 0;
let timer;
function stopPublicationScheduler() {
    generation++;
    clearTimeout(timer);
}
function startPublicationScheduler(ready) {
    stopPublicationScheduler();
    const run = generation;
    async function tick(recover = false) {
        if (run !== generation) return;
        try { await runPublications({ recover }); }
        catch (error) { console.error('Event publication pass failed:', error.message); }
        if (run === generation) timer = setTimeout(tick, 15000);
    }
    Promise.resolve(ready).catch(() => {}).then(() => tick(true));
}

module.exports = {
    schedulePublication, preparePublication, cancelPublication, publicationChanges, processPublication,
    runPublications, startPublicationScheduler, stopPublicationScheduler
};
