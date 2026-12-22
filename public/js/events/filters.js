/** Browser-local event views. Stored values are untrusted, just like URL parameters. */
import { escapeHtml, showToast } from '../core/ui.js';
import { eventStart, eventEnd, isRegistrationClosed, STATUS_CHIPS } from './cards.js';

export const EVENT_VIEWS = ['grid', 'list', 'calendar'];
const defaults = () => ({ category: '', search: '', from: '', to: '', mine: false, free: false });
const fresh = () => ({ view: 'grid', filter: defaults(), saved: [], selected: '' });
const validDay = value => value === '' || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
const validName = name => typeof name === 'string' && name.trim() && name.length <= 60;
const valid = filter => filter && typeof filter.category === 'string' && typeof filter.search === 'string'
    && typeof filter.free === 'boolean' && typeof filter.mine === 'boolean' && validDay(filter.from) && validDay(filter.to)
    && !(filter.from && filter.to && filter.from > filter.to);

let key;
let preferences = fresh();

export function readEventPreferences(userId) {
    key = userId ? 'dems_event_filters_' + userId : null;
    preferences = fresh();
    try {
        const value = key && JSON.parse(localStorage.getItem(key));
        if (value && EVENT_VIEWS.includes(value.view) && valid(value.filter) && Array.isArray(value.saved)
            && value.saved.every(item => item && validName(item.name) && valid(item.filter))
            && new Set(value.saved.map(item => item.name)).size === value.saved.length
            && (value.selected === '' || value.saved.some(item => item.name === value.selected))) preferences = value;
    } catch { /* Corrupt or unavailable storage starts with the normal card view. */ }
    updateNames();
    return preferences;
}

export function rememberEventView(view, filter) {
    preferences.view = view;
    preferences.filter = filter;
    if (!key || !valid(filter)) return;
    try { localStorage.setItem(key, JSON.stringify(preferences)); } catch { /* session only */ }
}

const field = id => document.getElementById('event-filter-' + id);

function updateNames() {
    const { selected, saved } = preferences;
    field('saved').innerHTML = '<option value="">Gespeicherte Filter</option>'
        + saved.map(({ name }) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
    field('saved').value = selected;
    field('name').value = selected;
    field('rename').disabled = field('delete').disabled = !saved.some(item => item.name === selected);
}

export function selectEventFilter(name) {
    const selected = preferences.saved.find(item => item.name === name);
    preferences.selected = selected?.name || '';
    updateNames();
    return selected?.filter || defaults();
}

export function changeEventFilter(action, filter) {
    const name = field('name').value.trim();
    const { saved, selected } = preferences;
    const index = saved.findIndex(item => item.name === selected);
    if (action === 'delete' && index !== -1) {
        saved.splice(index, 1);
        preferences.selected = '';
    } else {
        if (!validName(name)) return showToast('Bitte gib einen Filternamen mit höchstens 60 Zeichen ein.', 'warning');
        if (!valid(filter)) return showToast('Bitte prüfe den Zeitraum.', 'warning');
        if (saved.some(item => item.name === name)) return showToast('Dieser Filtername ist bereits vergeben.', 'warning');
        if (action === 'rename' && index !== -1) saved[index].name = name;
        else saved.push({ name, filter });
        preferences.selected = name;
    }
    updateNames();
    rememberEventView(preferences.view, filter);
    field('saved').focus();
}

// Compare local calendar days in the installation's zone, not UTC timestamps.
export function eventDay(date, timeZone) {
    return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

// A midnight end belongs to the preceding day. Keep zero-length dates on their starting day.
export function lastEventDay(event, timeZone) {
    const last = Math.max(eventStart(event).valueOf(), eventEnd(event).valueOf() - 1);
    return eventDay(new Date(last), timeZone);
}

function hasRoom(event, now) {
    if (isRegistrationClosed(event, now)) return false;
    if (event.slotSummary?.length && event.slotSummary.every(slot => slot.taken >= slot.capacity)) return false;
    const taken = Number(event.places?.taken ?? event.currentParticipants) || 0;
    return !(event.maxParticipants > 0) || taken < event.maxParticipants;
}

export function matchingEvents(events, filter = {}, now = new Date(), timeZone) {
    const { search = '', category, from, to, mine, free } = filter;
    const needle = search.trim().toLocaleLowerCase('de');
    function matches(event) {
        if (category && event.category !== category) return false;
        if (needle && ![event.title, event.description, event.category].some(text => String(text ?? '').toLocaleLowerCase('de').includes(needle))) return false;
        if (mine && !Object.hasOwn(STATUS_CHIPS, event.myStatus)) return false;
        if (free && !hasRoom(event, now)) return false;
        if (!from && !to) return true;
        const start = eventStart(event);
        if (!start) return false;
        return (!from || lastEventDay(event, timeZone) >= from) && (!to || eventDay(start, timeZone) <= to);
    }
    return events.flatMap(event => {
        if (!event.seriesDates?.length) return matches(event) ? [event] : [];
        const dates = event.seriesDates.filter(date => matches({ ...event, ...date }));
        if (!dates.length) return [];
        const representative = dates.find(date => date.id === event.id) || dates[0];
        return [{ ...event, ...representative, seriesDates: dates }];
    });
}
