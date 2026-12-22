/** Public, mention-free schedules. Every page keeps its own durable Discord message identity. */
const { db, doc, getDoc, getDocs, setDoc, collection, query, where } = require('../firebaseAdmin');
const { buildEventUrl, buildSiteUrl } = require('./eventUrl');
const { eventEndTime, isHiddenEvent, parseDate } = require('./eventListing');
const { hasRequirements } = require('./eventRequirements');
const { normalizeSitePreview } = require('./siteLive');
const { fromZonedParts, localDay, zonedParts } = require('./eventSeries');
const { getTimezone } = require('./timezone');
const { deliveryReceipt, syncPublication } = require('./discordDelivery');
const { configuredMessage, TemplateError } = require('./messageTemplates');
const { reportReady } = require('./eventReports');
const { createKeyedLock } = require('./keyedLock');
const { withEventLock } = require('./eventLock');
const { SitePageError, validate } = require('./siteCommon');
const { channels } = require('./newsMirror');

const digestLock = createKeyedLock();
const settingRef = doc(db, 'discordDigestSettings', 'config');
const kinds = ['weekly', 'overview'];
const PAGE_LENGTH = 2000;
const reportKey = id => 'report-' + id;

function currentWeek(now, zone) {
    const { year, month, day } = zonedParts(now, zone);
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const monday = day - (weekday + 6) % 7;
    const date = offset => fromZonedParts({ year, month, day: monday + offset, hour: 0, minute: 0 }, zone);
    return { start: date(0), end: date(7), key: localDay(date(0).toISOString(), zone) };
}

function publicAccess(event) {
    return event && !isHiddenEvent(event) && (!event.accessMode || event.accessMode === 'open') && !hasRequirements(event);
}

function publicDates(events, now) {
    return events.filter(event => event.status === 'active' && publicAccess(event) &&
        normalizeSitePreview(event.sitePreview).enabled && /^[\w-]{1,128}$/.test(event.id) &&
        typeof event.title === 'string' && event.title && eventEndTime(event) > now)
        .map(event => ({ id: event.id, title: event.title, start: parseDate(event.startDate) }))
        .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

function pages(kind, dates, week, zone) {
    const weekly = kind === 'weekly';
    const rows = weekly ? dates.filter(row => row.start >= week.start && row.start < week.end) : dates;
    const date = week.start.toLocaleDateString('de-DE', { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric' });
    const heading = weekly ? '**Wochenplan ab ' + date + '**' : '**Kommende Termine**';
    if (!rows.length) return [heading + '\nKeine freigegebenen Termine' + (weekly ? ' in dieser Woche.' : '.')];
    const format = new Intl.DateTimeFormat('de-DE', { timeZone: zone, weekday: 'short', day: '2-digit', month: '2-digit',
        hour: '2-digit', minute: '2-digit' });
    const chunks = [heading];
    for (const row of rows) {
        const title = Array.from(row.title).slice(0, 150).join('').replace(/[\r\n<>@*_~`[\]\\]/g, ' ').trim() || 'Event';
        const line = '\n' + format.format(row.start) + ' · [' + title + '](' + buildEventUrl(row.id) + ')';
        if (chunks.at(-1).length + line.length > PAGE_LENGTH) chunks.push(heading + ' · Teil ' + (chunks.length + 1));
        chunks[chunks.length - 1] += line;
    }
    return chunks;
}

async function syncPages(prefix, channelId, messages, publish) {
    let result = 'sent';
    for (let index = 0; ; index++) {
        const key = prefix + '-' + index;
        const withdrawn = index >= messages.length;
        if (withdrawn && !(await deliveryReceipt(key))?.messageId) break;
        const receipt = await syncPublication({
            key, channelId, withdrawn, content: withdrawn ? 'Diese Übersicht wurde zurückgezogen.' : messages[index]
        }, publish);
        if (!['sent', 'withdrawn'].includes(receipt.state)) {
            result = receipt.state;
            if (!receipt.messageId) break;
        }
    }
    return result;
}

async function activeEvents() {
    const snap = await getDocs(query(collection(db, 'events'), where('status', '==', 'active')));
    return snap.docs.map(row => ({ ...row.data(), id: row.id }));
}

/** Read the explicit selections. Missing settings keep both publications off.
 * @returns {Promise<object>} -> Weekly schedule and persistent overview channel IDs.
 */
async function digestSettings() {
    const config = (await getDoc(settingRef)).data();
    return { weekly: config?.weekly || '', overview: config?.overview || '' };
}

function target(kind, channel, week) {
    return kind + '-' + channel + (kind === 'weekly' ? '-' + week.key : '');
}

async function syncDigests({ settings, now = new Date(), events, publish } = {}) {
    const config = settings || await digestSettings();
    if (!config.weekly && !config.overview) return {};
    const zone = getTimezone();
    const week = currentWeek(now, zone);
    const dates = publicDates(events || await activeEvents(), now);
    const result = {};
    for (const kind of kinds) {
        const channel = config[kind];
        if (channel) result[kind] = await syncPages(target(kind, channel, week), channel, pages(kind, dates, week, zone), publish);
    }
    return result;
}

/** Refresh without overlapping scheduler and manual runs.
 * @param {object} [options] -> Optional event snapshot, test clock and transport.
 * @returns {Promise<object>} -> Delivery state per enabled schedule.
 */
function runDigests(options) {
    return digestLock('config', () => syncDigests(options));
}

/** Explicit selection also authorizes the initial publication.
 * @param {object} input -> Exact channel IDs, blank to disable.
 * @returns {Promise<object>} -> Saved settings and outcome.
 */
async function saveDigestSettings(input) {
    return digestLock('config', async () => {
        const valid = await channels();
        const previous = await digestSettings();
        validate(Object.keys(input).every(key => kinds.includes(key)) &&
            kinds.every(key => input[key] === '' || valid.some(item => item.id === input[key])),
        'Wähle für jede Übersicht einen öffentlichen Textkanal oder „Aus“.');
        const settings = { weekly: input.weekly, overview: input.overview };
        const week = currentWeek(new Date(), getTimezone());
        const warnings = [];
        for (const kind of kinds) {
            const old = previous[kind];
            if (!old || old === settings[kind]) continue;
            const state = await syncPages(target(kind, old, week), old, []);
            if (state !== 'sent') warnings.push('Eine alte Übersicht konnte nicht zurückgezogen werden. Prüfe den bisherigen Kanal.');
        }
        await setDoc(settingRef, settings);
        return { settings, warnings, results: await syncDigests({ settings }) };
    });
}

async function reportPreview(id, now = new Date()) {
    const event = (await getDoc(doc(db, 'events', id))).data();
    const report = (await getDoc(doc(db, 'eventReports', id))).data();
    validate(reportReady(event, now) && publicAccess(event) && report?.published?.summary?.trim(),
        'Wähle einen veröffentlichten Rückblick mit Zusammenfassung zu einem frei zugänglichen Event.');
    try {
        return await configuredMessage('report', {
            'event.title': event.title, 'report.summary': report.published.summary,
            'report.url': buildSiteUrl('event-reports/' + encodeURIComponent(id))
        });
    } catch (error) {
        if (error instanceof TemplateError) throw new SitePageError(400, error.message);
        throw error;
    }
}

/** Deliver only the saved and separately approved report excerpt, never results, names or feedback.
 * @param {object} request -> Selected published event, approval and target.
 * @returns {Promise<object>} -> Receipt.
 */
function publishReport({ id, channelId, approved, preview, now, publish }) {
    return withEventLock(id, async () => {
        validate(approved === true && (await channels()).some(row => row.id === channelId),
            'Gib den Rückblick ausdrücklich für einen öffentlichen Textkanal frei.');
        const content = await reportPreview(id, now);
        if (preview !== undefined && content !== preview) throw new SitePageError(409, 'Die Vorschau hat sich geändert. Prüfe sie erneut.');
        return syncPublication({ key: reportKey(id), channelId, content }, publish);
    });
}

/** Replace the message with a neutral notice whenever the underlying release is withdrawn.
 * @param {string} id -> Event ID.
 * @param {Function} [publish] -> Transport.
 * @returns {Promise<object|null>} -> Receipt if one exists.
 */
async function withdrawReport(id, publish) {
    const key = reportKey(id);
    const previous = await deliveryReceipt(key);
    if (!previous?.messageId) return null;
    return syncPublication({ key, channelId: previous.channelId, content: 'Dieser Rückblick wurde zurückgezogen.', withdrawn: true }, publish);
}

module.exports = { runDigests, saveDigestSettings, digestSettings, reportPreview, publishReport, withdrawReport };
