/** The one local snapshot is opt-in. The marker is a non-authenticating device reference. */
const KEY = 'dems_offline_v1';
const MAX_AGE = 6 * 60 * 60 * 1000;
const labels = new Map([
    ['accepted', 'Angemeldet'], ['pending', 'Angefragt'], ['waitlisted', 'Warteliste'],
    ['tentative', 'Vielleicht'], ['offered', 'Platz angeboten'], ['substitute', 'Ersatzbank']
]);

function browserReference() {
    try { return (document.cookie.match(/(?:^|; *)dems-browser=([a-f0-9]{32})(?:;|$)/) || [])[1]; }
    catch { return undefined; }
}

export function forgetOffline() {
    try { localStorage.removeItem(KEY); } catch { /* Nothing is available in this browser. */ }
}

// Existing snapshots can predate the server-side removal of links from titles.
function offlineTitle(text) {
    return text.slice(0, 200).replace(/\S+/gu, word =>
        /:\/{2}|www\.|^\/|[?&#][\w-]+=|#\w+\/|(?:^|[\[(])\/(?:api|auth|calendar)\//i.test(word) ? '[Link]' : word);
}

function projection(reference, snapshot, now) {
    if (!reference || browserReference() !== reference || !Array.isArray(snapshot?.events)) return null;
    const updated = Date.parse(snapshot.asOf);
    const expires = Date.parse(snapshot.expiresAt);
    if (!(updated <= now + 60000 && expires > now && expires > updated && expires - updated <= MAX_AGE)) return null;
    const events = snapshot.events.slice(0, 30)
        .filter(row => typeof row?.title === 'string' && Number.isFinite(Date.parse(row.startDate)) && labels.has(row.status))
        .map(row => ({
            title: offlineTitle(row.title), startDate: new Date(row.startDate).toISOString(),
            endDate: Number.isFinite(Date.parse(row.endDate)) ? new Date(row.endDate).toISOString() : '', status: row.status
        }));
    return { reference, asOf: new Date(updated).toISOString(), expiresAt: new Date(expires).toISOString(), events };
}

export function readOffline(now = Date.now()) {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return null;
        const saved = JSON.parse(raw);
        const snapshot = projection(saved.reference, saved, now);
        if (snapshot) {
            const safe = JSON.stringify(snapshot);
            if (safe !== raw) localStorage.setItem(KEY, safe);
            return snapshot;
        }
    } catch { /* Storage is optional. */ }
    forgetOffline();
    return null;
}

export function storeOffline(reference, data) {
    try {
        const snapshot = projection(reference, data, Date.now());
        if (!snapshot) return false;
        localStorage.setItem(KEY, JSON.stringify(snapshot));
        return true;
    } catch { return false; }
}

function add(parent, tag, content) {
    const element = document.createElement(tag);
    if (content) element.textContent = content;
    parent.append(element);
    return element;
}

const time = date => new Date(date).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
export function renderOffline(container) {
    const data = readOffline();
    container.replaceChildren();
    if (!data) {
        add(container, 'p', 'Auf diesem Gerät sind keine aktuellen Termine gespeichert. Stelle die Verbindung wieder her und öffne dein Profil, um die Offline-Ansicht einzurichten.');
        return;
    }
    add(container, 'p', 'Stand vom ' + time(data.asOf) + '. Die Angaben können inzwischen abweichen.');
    if (!data.events.length) add(container, 'p', 'Beim letzten Abruf standen keine eigenen Termine an.');
    const list = add(container, 'ul');
    for (const event of data.events) {
        const item = add(list, 'li');
        add(item, 'strong', event.title);
        add(item, 'span', time(event.startDate) + (event.endDate ? ' bis ' + time(event.endDate) : ''));
        add(item, 'span', labels.get(event.status));
    }
}
