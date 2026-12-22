/** Month, week, day and chronological agenda share one filtered collection. */
import { registerActions } from '../core/actions.js';
import { escapeHtml } from '../core/ui.js';
import { renderStatusChip, eventStart } from './cards.js';
import { fetchEventPages } from './event-pages.js';
import { eventDay } from './filters.js';
import { calendarRange, dayLabel, entriesInRange, moveDay, scheduleTime } from './schedule.js';

export const CALENDAR_EVENTS_URL = '/api/events?limit=500';
const MODES = { month: 'Monat', week: 'Woche', day: 'Tag', agenda: 'Zeitstrahl' };
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const MAX_EVENTS_PER_DAY = 3;

export let calendarEvents = null;
export let calendarFilter = events => events;
let mode = 'month';
let cursor;
let timeZone;
let limited;
let loading;
let anchor;

export function forgetCalendarEvents() {
    calendarEvents = null;
    loading = null;
}

export async function showCalendar(filter = calendarFilter, from = '') {
    calendarFilter = filter;
    if (calendarEvents === null) {
        const pending = loading ||= fetchEventPages(CALENDAR_EVENTS_URL);
        try {
            const result = await pending;
            if (pending !== loading) return;
            calendarEvents = result.data;
            timeZone = result.timeZone;
            limited = result.limited;
        } catch {
            if (pending !== loading) return;
            loading = null;
            document.getElementById('events-calendar').innerHTML = '<div class="alert alert-warning">Der Kalender konnte nicht geladen werden. <button type="button" class="btn btn-sm btn-secondary" data-click="showEventsSection">Erneut versuchen</button></div>';
            return;
        }
    }
    if (from && from !== anchor) cursor = from;
    anchor = from;
    renderCalendar(calendarFilter(calendarEvents));
}

function goTo(day, focusSelector) {
    cursor = day;
    renderCalendar(calendarFilter(calendarEvents || []));
    document.querySelector('#events-calendar ' + focusSelector)?.focus();
}

export function shiftCalendarMonth(delta) {
    const range = calendarRange(mode, cursor);
    const previous = moveDay(range.from, -1);
    const next = moveDay(range.to, 1);
    const target = mode === 'agenda' && delta < 0 ? moveDay(range.from, -30) : (delta < 0 ? previous : next);
    goTo(target, `[data-delta="${delta}"]`);
}

function monthDays(entries, range, today) {
    const first = new Date(range.from + 'T12:00:00Z');
    const offset = (first.getUTCDay() + 6) % 7;
    const days = Number(range.to.slice(-2));
    const cells = Math.ceil((offset + days) / 7) * 7;
    const rows = WEEKDAYS.map(name => `<div class="calendar-day-name">${name}</div>`);
    for (let index = 0; index < cells; index++) {
        const day = moveDay(range.from, index - offset);
        const other = day < range.from || day > range.to;
        const matching = other ? [] : entries.filter(entry => entry.first <= day && entry.last >= day);
        const title = dayLabel(day);
        const links = matching.slice(0, MAX_EVENTS_PER_DAY).map(({ event }) => {
            const id = escapeHtml(String(event.id));
            const name = escapeHtml(String(event.title || 'Event'));
            return `<a class="calendar-day-event" href="#event/${id}" data-click="navigateTo" data-route="event/${id}" title="${name}">${name}</a>`;
        });
        if (matching.length > MAX_EVENTS_PER_DAY) {
            links.push(`<a href="#events" data-click="calendarDay" data-day="${day}" aria-label="Alle Termine am ${title}"><div class="calendar-day-event calendar-day-more">+${matching.length - MAX_EVENTS_PER_DAY} mehr</div></a>`);
        }
        rows.push(`<div class="calendar-day${other ? ' other-month' : ''}${day === today ? ' today' : ''}">
            <button type="button" class="day-number" data-click="calendarDay" data-day="${day}" aria-label="${title}, ${matching.length} Termine">${Number(day.slice(-2))}</button>
            <div class="calendar-day-events">${links.join('')}</div>
        </div>`);
    }
    return `<div class="calendar-grid">${rows.join('')}</div>`;
}

function timeline(entries, range) {
    const rows = [];
    for (let day = range.from; day <= range.to; day = moveDay(day, 1)) {
        const matches = entries.filter(row => row.first <= day && day <= row.last &&
            (mode !== 'agenda' || row.first === day || day === range.from));
        if (mode === 'agenda' && !matches.length) continue;
        const links = matches.map(({ event, first }) => `<a class="schedule-entry" href="#event/${escapeHtml(String(event.id))}">
            <span>${first < day ? dayLabel(first) + ', ' : ''}${scheduleTime(event, timeZone)}</span>
            <strong>${escapeHtml(String(event.title || 'Event'))}</strong>${renderStatusChip(event.myStatus)}
        </a>`).join('');
        rows.push(`<section class="schedule-day"><h4>${dayLabel(day)}</h4>${links || '<p>Keine Termine</p>'}</section>`);
    }
    return rows.join('') || '<p>Keine Termine in diesem Zeitraum.</p>';
}

export function renderCalendar(events) {
    const today = eventDay(new Date(), timeZone);
    cursor ||= today;
    const range = calendarRange(mode, cursor);
    const entries = entriesInRange(events, range, timeZone).map(event => {
        const first = eventDay(eventStart(event), timeZone);
        return { event, first, last: event.lastDay };
    });
    const display = mode === 'month'
        ? new Date(range.from + 'T12:00:00Z').toLocaleDateString('de-DE', { timeZone: 'UTC', month: 'long', year: 'numeric' })
        : dayLabel(range.from) + (range.to !== range.from ? ' – ' + dayLabel(range.to) : '');
    const buttons = Object.entries(MODES).map(([id, label]) => `<button type="button" class="btn btn-sm btn-outline-light${id === mode ? ' active' : ''}" aria-pressed="${id === mode}" data-click="calendarMode" data-mode="${id}">${label}</button>`).join('');
    document.getElementById('events-calendar').innerHTML = `<div class="calendar-container">
        <div class="schedule-modes" role="group" aria-label="Kalenderansicht">${buttons}
            <button type="button" class="btn btn-sm btn-secondary" data-click="calendarToday">Heute</button>
        </div>
        <div class="calendar-header">
            <button type="button" class="btn btn-sm btn-outline-light" data-click="shiftCalendarMonth" data-delta="-1" aria-label="Zurück"><i class="bi bi-chevron-left"></i></button>
            <h4 tabindex="-1" aria-live="polite">${display}</h4>
            <button type="button" class="btn btn-sm btn-outline-light" data-click="shiftCalendarMonth" data-delta="1" aria-label="Vor"><i class="bi bi-chevron-right"></i></button>
        </div>
        ${limited ? '<p class="text-warning" role="alert">Die Ergebnisse sind unvollständig. <button type="button" class="btn btn-secondary btn-sm" data-click="showEventsSection">Erneut laden</button></p>' : ''}
        ${mode === 'month' ? monthDays(entries, range, today) : timeline(entries, range)}
        <small class="text-secondary">Zeitzone: ${escapeHtml(timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone)}</small>
    </div>`;
}

registerActions({
    shiftCalendarMonth: el => shiftCalendarMonth(Number(el.dataset.delta)),
    calendarToday: () => goTo(eventDay(new Date(), timeZone), '[data-click="calendarToday"]'),
    calendarMode: el => {
        mode = el.dataset.mode;
        goTo(cursor, `[data-mode="${mode}"]`);
    },
    calendarDay: el => {
        mode = 'day';
        goTo(el.dataset.day, '.calendar-header h4');
    }
});
