/** A plan stores minute offsets. Dates, phases and the highlighted item are derived. */
const { parseDate, eventEndTime } = require('./eventListing');
const minute = 60000;

function validProgram(event) {
    const { program } = event;
    if (program === undefined) return true;
    if (!Array.isArray(program) || program.length > 40) return false;
    const start = parseDate(event.startDate);
    const duration = start ? (eventEndTime(event) - start) / minute : Infinity;
    const seen = new Set();
    let previous;
    for (const point of program) {
        if (typeof point?.id !== 'string' || !/^[\w-]{1,64}$/.test(point.id) || seen.has(point.id)
            || typeof point.title !== 'string' || !point.title.trim() || point.title.length > 120
            || !Number.isSafeInteger(point.start) || point.start < 0 || point.start >= duration || point.start > 525600
            || (point.end !== undefined && (!Number.isSafeInteger(point.end) || point.end <= point.start || point.end > duration || point.end > 525600))
            || Object.keys(point).some(key => !['id', 'title', 'start', 'end'].includes(key))) return false;
        if (previous && (previous.start >= point.start || previous.end > point.start)) return false;
        seen.add(point.id);
        previous = point;
    }
    return true;
}

function programTimeline(event) {
    const start = parseDate(event.startDate);
    if (!start || !event.program?.length || !validProgram(event)) return null;
    const end = eventEndTime(event);
    const iso = minutes => new Date(start.getTime() + minutes * minute).toISOString();
    const items = event.program.map(({ id, title, start: from, end: to }, index) => {
        const until = to ?? event.program[index + 1]?.start;
        return { id, title, startDate: iso(from), endDate: until === undefined ? end.toISOString() : iso(until) };
    });
    const status = { draft: 'Entwurf', cancelled: 'Abgesagt', archived: 'Archiviert' }[event.status];
    if (status) return { phase: status, phases: [], items };
    const deadline = parseDate(event.registrationDeadline);
    const phases = [];
    if (deadline && deadline < start) phases.push({ at: deadline.toISOString(), label: 'Vorbereitung' });
    phases.push({ at: start.toISOString(), label: 'Live' }, { at: end.toISOString(), label: 'Abschluss' });
    return { phase: 'Anmeldung', phases, items };
}

function programAt(timeline, now) {
    const phase = timeline.phases.findLast(item => Date.parse(item.at) <= now)?.label || timeline.phase;
    const current = phase === 'Live' ? timeline.items.find(item => Date.parse(item.startDate) <= now && now < Date.parse(item.endDate)) : undefined;
    const next = timeline.phases.length ? timeline.items.find(item => Date.parse(item.startDate) > now) : undefined;
    return { phase, current, next };
}

module.exports = { validProgram, programTimeline, programAt };
