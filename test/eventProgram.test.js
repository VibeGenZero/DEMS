const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validProgram, programTimeline, programAt } = require('../utils/eventProgram');
const { seriesUpdateFields } = require('../utils/eventSeries');
const { loadFrontendApp, createTempDir } = require('./helpers');
process.env.DEV_MOCK = 'true';
process.env.DEV_SQLITE_PATH = require('node:path').join(createTempDir('program'), 'events.sqlite');
require('../bot');
const { buildEventAnnouncement } = require('../bot/messages');

const program = [{ id: 'a', title: '<Start>', start: 0 }, { id: 'b', title: 'Runde', start: 30, end: 70 }];
const event = { title: 'Raid', status: 'active', startDate: '2030-10-12T10:00:00Z', registrationDeadline: '2030-10-12T09:30:00Z', program };

test('offsets move with a series date, current point changes at the exact boundary once', () => {
    const data = programTimeline(event);
    const later = programTimeline({ ...event, ...seriesUpdateFields(event), startDate: '2030-10-12T11:00:00Z' });
    assert.equal(Date.parse(later.items[1].startDate) - Date.parse(data.items[1].startDate), 3600000);
    assert.deepEqual(seriesUpdateFields(event).program, program);
    const at = time => programAt(data, Date.parse('2030-10-12T' + time + 'Z'));
    assert.equal(at('09:00:00').phase, 'Anmeldung');
    assert.equal(at('09:30:00').phase, 'Vorbereitung');
    assert.equal(at('10:29:59.999').current.id, 'a');
    assert.equal(at('10:29:59.999').next.id, 'b');
    assert.equal(at('10:30:00').current.id, 'b');
    assert.equal(at('10:30:00.001').current.id, 'b');
    assert.equal(at('11:10:00').current, undefined);
    assert.equal(at('12:00:00').phase, 'Abschluss');
    assert.equal(programTimeline({ ...event, program: [] }), null);
    for (const status of ['cancelled', 'archived', 'draft']) {
        const timeline = programTimeline({ ...event, status });
        assert.notEqual(programAt(timeline, Date.parse(event.startDate)).phase, 'Live');
        assert.equal(programAt(timeline, Date.parse(event.startDate)).current, undefined);
    }
});

test('reject invalid plans including duplicate IDs, unordered or overlapping entries and negative durations', () => {
    assert.equal(validProgram(event), true);
    for (const part of [{ id: 'a' }, { title: ' ' }, { title: {} }, { start: 0 }, { start: -1 }, { start: 1.5 },
        { start: 120 }, { end: 30 }, { end: -1 }, { end: 150 }, { start: '2' }, { code: 'private' }]) {
        assert.equal(validProgram({ ...event, program: [program[0], { ...program[1], ...part }] }), false);
    }
    assert.equal(validProgram({ ...event, program: [{ ...program[0], end: 31 }, program[1]] }), false);
});

test('the browser timeline and Discord announcement use the same event-relative minutes', async () => {
    const { app } = await loadFrontendApp();
    const timeline = programTimeline(event);
    const output = app.programMarkup(timeline, Date.parse(event.startDate));
    assert.match(output, /&lt;Start&gt;/);
    assert.match(output, /aria-current="step"/);
    assert.match(output, /Als Nächstes/);
    const announcement = JSON.stringify(buildEventAnnouncement(event, 'a'));
    assert.match(announcement, new RegExp(String(Date.parse(timeline.items[1].startDate) / 1000)));
});
