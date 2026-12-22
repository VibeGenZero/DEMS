/** Charts are enhancements to visible table cells. Each cell has one numeric source. */
const metrics = [
    ['attendanceRate', 'Teilnahmequote', true],
    ['occupancyRate', 'Auslastung', true],
    ['noShowRate', 'Nicht erschienen', true],
    ['checkedIn', 'Check-ins', false],
    ['accepted', 'Zusagen', false]
];

const date = iso => new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
const period = row => `${date(row.from)} – ${date(row.to)}`;

function bar(value, max, percent) {
    if (!Number.isFinite(value)) return '–';
    return `<span class="d-block">${value}${percent ? ' %' : ''}</span><progress class="capacity-meter" aria-hidden="true"
        value="${value}" max="${max}"></progress>`;
}

function change(value, percent) {
    if (!Number.isFinite(value)) return '–';
    return `${value > 0 ? '+' : ''}${value}${percent ? ' Prozentpunkte' : ''}`;
}

function summary(data) {
    const { comparison, totals } = data;
    if (!comparison?.totals) return '<p>Keine Vergleichsdaten im vorherigen Zeitraum.</p>';
    const rows = metrics.map(([key, title, percent]) => {
        const previous = comparison.totals[key];
        const max = Math.max(percent ? 100 : 1, totals[key] || 0, previous || 0);
        return `<tr><th scope="row">${title}</th>
            <td data-label="Aktuell">${bar(totals[key], max, percent)}</td>
            <td data-label="Vorher">${bar(previous, max, percent)}</td>
            <td data-label="Änderung">${change(comparison.difference?.[key], percent)}</td></tr>`;
    });
    return `<table class="data-table">
        <caption class="caption-top">Vergleich mit ${period(comparison)}</caption>
        <thead><tr><th scope="col">Kennzahl</th><th scope="col">Aktuell</th><th scope="col">Vorher</th>
        <th scope="col">Änderung</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

export function renderInsightComparison(data) {
    const counts = data.activities;
    const summaryLine = counts && [counts.events, counts.rounds, counts.linked, counts.total].every(Number.isInteger)
        ? `<section class="glass-card p-3 mt-4 text-break" aria-labelledby="insights-activities">
            <h3 id="insights-activities" class="insights-card-title">Abgeschlossene Aktivitäten</h3>
            <p>${counts.events} Events · ${counts.rounds} Spielrunden · <strong>${counts.total} insgesamt</strong></p>
            <p class="mb-0 text-secondary">Davon mit einem Event verknüpft · ${counts.linked}. Diese Runden zählen in der Summe nur einmal.</p>
        </section>` : '';
    if (!data.period || !data.totals?.events || !data.series?.length) return summaryLine;
    const columns = metrics.map(([key, title, percent]) => ({
        key, title, percent, max: Math.max(percent ? 100 : 1, ...data.series.map(bucket => bucket.totals[key] || 0))
    }));
    return summaryLine + `<section class="glass-card p-3 mt-4 text-break" aria-labelledby="insights-comparison-title">
        <h3 id="insights-comparison-title" class="insights-card-title">Zeitvergleich</h3>
        <p>Aktuell ${period(data.period)}</p>
        <p class="text-secondary">Legende · Die Balken vergleichen dieselbe Kennzahl über die Zeit.
            Ein Strich bedeutet, dass die Berechnungsgrundlage fehlt. Quoten vergleichen wir in Prozentpunkten.</p>
        ${summary(data)}
        <details class="mt-3"><summary>Verlauf anzeigen</summary>
            <div class="table-viewport" role="region" aria-label="Teilzeiträume" tabindex="0">
            <table class="data-table"><caption class="caption-top">Teilzeiträume nach Eventbeginn, jeweils bis zum angegebenen Endzeitpunkt (ausschließlich).</caption>
            <thead><tr><th scope="col">Zeitraum</th>${columns.map(column => `<th scope="col">${column.title}</th>`).join('')}</tr></thead>
            <tbody>${data.series.map(row => `<tr><th scope="row">${period(row)}</th>
                ${columns.map(({ key, title, percent, max }) => `<td data-label="${title}">${bar(row.totals[key], max, percent)}</td>`).join('')}</tr>`).join('')}
            </tbody></table>
            </div>
        </details>
    </section>`;
}
