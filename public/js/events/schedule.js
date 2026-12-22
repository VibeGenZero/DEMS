/** A calendar cursor is a civil day, never a fixed number of hours since midnight. */
import { eventStart, eventEnd } from './cards.js';
import { eventDay, lastEventDay } from './filters.js';

const civil = day => new Date(day + 'T12:00:00Z');
const key = date => date.toISOString().slice(0, 10);

export function moveDay(day, count) {
    const date = civil(day);
    date.setUTCDate(date.getUTCDate() + count);
    return key(date);
}

export function calendarRange(mode, day) {
    const date = civil(day);
    if (mode === 'month') {
        date.setUTCMonth(date.getUTCMonth() + 1, 0);
        return { from: day.slice(0, 8) + '01', to: key(date) };
    }
    const from = mode === 'week' ? moveDay(day, -((date.getUTCDay() + 6) % 7)) : day;
    const days = mode === 'agenda' ? 30 : (mode === 'week' ? 7 : 1);
    return { from, to: moveDay(from, days - 1) };
}

export function calendarEntries(events) {
    const entries = new Map();
    for (const event of events) {
        for (const date of event.seriesDates?.length ? event.seriesDates : [event]) {
            const row = { ...event, ...date };
            if (eventStart(row)) entries.set(row.id, row);
        }
    }
    return [...entries.values()].sort((a, b) => eventStart(a) - eventStart(b));
}

export function entriesInRange(events, { from, to }, timeZone) {
    return calendarEntries(events).flatMap(event => {
        const start = eventStart(event);
        const lastDay = lastEventDay(event, timeZone);
        return eventDay(start, timeZone) <= to && lastDay >= from ? [{ ...event, lastDay }] : [];
    });
}

export function dayLabel(day) {
    return civil(day).toLocaleDateString('de-DE', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function scheduleTime(event, timeZone) {
    const start = eventStart(event);
    const end = eventEnd(event);
    const time = date => date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone });
    const first = eventDay(start, timeZone);
    const last = eventDay(end, timeZone);
    return time(start) + ' – ' + (first === last ? '' : dayLabel(last) + ', ') + time(end);
}
