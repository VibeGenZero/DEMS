/** A stream carries just an invalidation. Every fresh projection checks access again. */
const { randomUUID } = require('node:crypto');
const { isHiddenEvent } = require('./eventListing');
const listeners = new Set();
let revision = randomUUID();
let scheduledFor = Infinity;
let timer;

function signalSite() {
    revision = randomUUID();
    for (const refresh of [...listeners]) refresh();
}

function observeSite(refresh) {
    listeners.add(refresh);
    return () => listeners.delete(refresh);
}

function card(event) {
    if (event?.status !== 'active' || isHiddenEvent(event) || event.sitePreview?.enabled !== true) return null;
    return JSON.stringify([event.title, event.startDate, event.endDate, event.sitePreview.text,
        event.sitePreview.includeBanner ? event.bannerUrl : '']);
}

function changedEvent(before, after) {
    if (card(before) !== card(after)) signalSite();
}

// All viewers share one deadline timer. A read after the deadline schedules the next change.
function refreshSiteAt(time) {
    const now = Date.now();
    if (!(time > now && time < scheduledFor)) return;
    clearTimeout(timer);
    scheduledFor = time;
    timer = setTimeout(() => {
        scheduledFor = Infinity;
        signalSite();
    }, Math.min(time - now + 5, 2147483647));
    timer.unref();
}

module.exports = { observeSite, changedEvent, signalSite, refreshSiteAt, siteVersion: () => revision };
