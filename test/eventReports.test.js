const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeReport, feedbackAggregate, reportReady } = require('../utils/eventReports');

test('rank order preserves ties and optional values, with an independent text-only report', () => {
    const rows = [{ rank: 2, name: 'Felix', value: '38' }, { rank: 1, name: 'Mika' }, { rank: 1, name: 'Ana' }];
    const report = normalizeReport({ summary: 'Ende', rows });
    assert.deepEqual(report.rows.map(item => item.name), ['Mika', 'Ana', 'Felix']);
    assert.equal(report.rows[2].value, '38');
    assert.deepEqual(normalizeReport({ summary: 'Text' }).rows, []);
    for (const bad of [{ rows: [] }, { summary: '' }, { summary: 'X', checkinCode: 'a' }, { rows: [{ rank: 0, name: 'M' }] },
        { rows: [{ rank: 1, name: 'M', answers: ['X'] }] }, { summary: 'X', gallery: ['url'] }]) assert.throws(() => normalizeReport(bad));
});

test('aggregate exposes only count and average, single opinions and disabled cases yield no summary', () => {
    const answers = [1, 4, 5].map(rating => ({ rating, comment: 'Geheim', userId: 'private' }));
    assert.equal(feedbackAggregate([]), null);
    assert.equal(feedbackAggregate(answers.slice(0, 1)), null);
    assert.deepEqual(feedbackAggregate(answers), { count: 3, average: 3.3 });
    const dates = { startDate: '2000-01-01', endDate: '2000-01-02' };
    for (const status of ['active', 'archived']) assert.equal(reportReady({ ...dates, status }), true);
    for (const status of ['draft', 'cancelled']) assert.equal(reportReady({ ...dates, status }), false);
    assert.equal(reportReady({ status: 'active', startDate: '2099-01-01' }), false);
});
