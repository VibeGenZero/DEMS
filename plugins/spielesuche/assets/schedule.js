/** Time windows stay in the local profile form until a deliberate save. */
import { kit, icon } from './views.js';

const weekdays = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin';
const dirty = 'data-input="p:spielesuche:dirty"';

export function scheduleControls(ui, field, markDirty) {
    const { escapeHtml: esc } = ui.helpers;
    const { button, option } = kit(esc);
    const value = key => field(key).value;
    const selected = () => [...field('windows').querySelectorAll('fieldset')].map(row => ({
        day: Number(row.querySelector('select').value),
        from: row.querySelector('[data-time=from]').value,
        to: row.querySelector('[data-time=to]').value
    }));

    function drawWindows(rows) {
        field('windows').innerHTML = rows.map((row, i) => `<fieldset class="sg-stack">
            <legend>Zeitfenster ${i + 1}</legend>
            <label>Wochentag<select class="form-select" ${dirty}>
                ${weekdays.map((day, j) => `<option value="${j + 1}"${j + 1 === row.day ? ' selected' : ''}>${day}</option>`).join('')}
            </select></label>
            <div class="sg-actions">
                <label>Von<input type="time" class="form-control" data-time="from" ${dirty} value="${esc(row.from)}"></label>
                <label>Bis<input type="time" class="form-control" data-time="to" ${dirty} value="${esc(row.to)}"></label>
                ${rows.length > 1 ? button('removeWindow', 'Entfernen', String(i), 'ghost', ' aria-label="Zeitfenster ' + (i + 1) + ' entfernen"') : ''}
            </div></fieldset>`).join('');
        field('more-windows').hidden = rows.length >= 10;
    }

    function editWindow(action, id) {
        const rows = selected();
        if (action === 'addWindow' && rows.length < 10) {
            rows.push({ day: (rows.at(-1)?.day || 0) % 7 + 1, from: '19:00', to: '22:00' });
        } else if (action === 'removeWindow' && rows.length > 1) rows.splice(Number(id), 1);
        drawWindows(rows);
        field('windows').lastElementChild.querySelector('select').focus();
        markDirty();
    }

    function sharing() {
        field('time-settings').hidden = !field('share-times').checked;
        markDirty();
    }

    function fill(availability) {
        field('share-times').checked = !!availability;
        field('time-settings').hidden = !availability;
        field('match-zone').value = availability?.zone || localZone();
        for (const key of ['games', 'platforms', 'languages']) field('match-' + key).value = (availability?.[key] || []).join(', ');
        drawWindows(availability?.windows || [{ day: 5, from: '19:00', to: '22:00' }]);
    }

    function collect() {
        if (!field('share-times').checked) return null;
        const list = key => value('match-' + key).split(',').map(s => s.trim()).filter(Boolean);
        return { zone: value('match-zone').trim(), games: list('games'), platforms: list('platforms'),
            languages: list('languages'), windows: selected() };
    }

    function render(data, initial) {
        if (initial) {
            field('series-zone').value = localZone();
            const zones = Intl.supportedValuesOf?.('timeZone') || [];
            field('zones').innerHTML = ['UTC', ...zones].map(zone => option(zone, zone)).join('');
        }
        const { series, suggestions = [] } = data;
        field('suggestions').innerHTML = suggestions.length ? `<h4>${icon('people')} Passende Kontakte</h4>
            <p>Ihr habt gemeinsame Spielzeiten und mögt dasselbe Spiel.</p>
            <ul>${suggestions.map(row => `<li><strong>${esc(row.name)}</strong> · ${esc(row.game)} · ${esc(row.platform)} · ${esc(row.language)}</li>`).join('')}</ul>` : '';
        const panel = field('series');
        panel.hidden = !series;
        if (!series) {
            panel.replaceChildren();
            return;
        }
        const date = new Intl.DateTimeFormat('de-DE', { timeZone: series.zone, dateStyle: 'medium', timeStyle: 'short' });
        const html = `<div class="sg-heading"><h4>${icon('calendar-week')} ${esc(series.game)} · Wöchentlich</h4>
            ${button('stopSeries', 'Serie beenden', series.dates[0].id, 'danger-soft')}</div>
            <p>Alle Zeiten in ${esc(series.zone)}. Nach jeder Runde öffnet die nächste zur Anmeldung.</p>
            <ol class="sg-stack">${series.dates.map(row => {
                const label = date.format(new Date(row.start));
                const skip = button('skipDate', 'Auslassen', row.id, 'ghost', ' aria-label="Auslassen · ' + esc(label) + '"');
                return `<li class="sg-heading"><time datetime="${esc(row.start)}">${esc(label)} Uhr</time>
                    ${Date.parse(row.start) > Date.now() ? skip : 'Läuft'}</li>`;
            }).join('')}</ol>`;
        if (panel.previousHtml !== html || !panel.children.length) {
            panel.innerHTML = html;
            panel.previousHtml = html;
        }
    }

    return { editWindow, sharing, collect, fill, render };
}
