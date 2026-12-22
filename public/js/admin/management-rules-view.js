/** Present the server catalogue, declarative rule and returned step statuses. */
import { escapeHtml } from '../core/ui.js';

const triggers = { remaining: 'Restzeit', accepted: 'Zusagen erreicht', completed: 'Abgeschlossene Teilnahmen', ended: 'Eventende' };
const fields = { accepted: 'Zusagen', remainingHours: 'Reststunden', completed: 'Abgeschlossene Teilnahmen', ended: 'Event beendet' };
const actions = { message: 'Nachricht senden', role: 'Rolle vergeben', feedback: 'Feedback anfragen', recap: 'Rückblick entwerfen' };
const signs = { lt: 'kleiner als', eq: 'gleich', gte: 'mindestens' };
const states = { matched: 'Erfüllt', failed: 'Fehlgeschlagen', skipped: 'Übersprungen', done: 'Ausgeführt', retry: 'Wiederholung geplant', running: 'Läuft' };
const yesNo = { true: 'Ja', false: 'Nein' };
const esc = value => escapeHtml(String(value ?? ''));

function input(field, label, value, type = 'text') {
    return `<label class="d-block mb-2">${esc(label)}
        <input type="${type}" class="form-control" data-input="editRuleField" data-field="${esc(field)}"
        value="${esc(value)}"></label>`;
}

function select(field, label, value, options, boolean = false) {
    const absent = !Object.hasOwn(options, String(value));
    const option = (key, name) => `<option value="${esc(key)}"${String(value) === key ? ' selected' : ''}>${esc(name)}</option>`;
    return `<label class="d-block mb-2">${esc(label)}
        <select class="form-select" data-change="editRuleField" data-field="${esc(field)}"${boolean ? ' data-boolean="true"' : ''}>
        ${absent ? option(value, 'Nicht verfügbar · ' + value) : ''}
        ${Object.entries(options).map(([key, name]) => option(key, name)).join('')}</select></label>`;
}

function choices(rows, placeholder) {
    return Object.fromEntries([['', placeholder], ...rows.map(row => [row.id, row.name || row.title])]);
}

function stepName(row, catalog) {
    if (row.kind !== 'plugin') return actions[row.kind] || 'Unbekannte Aktion';
    return catalog.plugins.find(item => item.key === row.key)?.title || 'Nicht verfügbar · ' + row.key;
}

export function ruleSentence(rule, catalog) {
    const { trigger } = rule;
    const when = {
        remaining: `noch ${trigger.hours} Stunden bis zum Beginn bleiben`,
        accepted: `mindestens ${trigger.count} Zusagen vorliegen`,
        completed: `ein Mitglied ${trigger.count} Teilnahmen abgeschlossen hat`,
        ended: 'das Event endet'
    };
    const conditions = rule.conditions.map(row => `${fields[row.field]} ${signs[row.op]} ${yesNo[row.value] || row.value}`);
    const then = rule.actions.map(row => stepName(row, catalog)).join(', dann ');
    return 'Wenn ' + [when[trigger.kind], ...conditions].join(' und ') + ', dann ' + (then || 'Aktion auswählen') + '.';
}

function condition(row, index) {
    const key = 'conditions.' + index;
    const ended = row.field === 'ended';
    return `<div class="row g-2 align-items-end mb-3">
        <div class="col-md-4">${select(key + '.field', 'Bedingung', row.field, fields)}</div>
        <div class="col-md-3">${select(key + '.op', 'Vergleich', row.op, ended ? { eq: signs.eq } : signs)}</div>
        <div class="col-md-3">${ended ? select(key + '.value', 'Wert', row.value, yesNo, true) : input(key + '.value', 'Wert', row.value, 'number')}</div>
        <div class="col-md-2"><button class="btn btn-ghost mb-2" data-click="removeRuleCondition" data-index="${index}">Entfernen</button></div>
    </div>`;
}

function parameters(key, row, plugin) {
    if (!plugin) return '<p role="alert">Diese Plugin-Aktion ist nicht verfügbar. Entferne oder ersetze den Schritt.</p>';
    return Object.entries(plugin.parameters).map(([name, field]) => {
        const path = key + '.parameters.' + name;
        const value = row.parameters[name];
        const label = field.label + (field.required ? ' (Pflichtfeld)' : '');
        if (field.type === 'boolean') return select(path, label, value ?? '', { '': 'Bitte wählen', ...yesNo }, true);
        return input(path, label, value, field.type === 'number' ? 'number' : 'text');
    }).join('');
}

function action(row, index, catalog, count) {
    const key = 'actions.' + index;
    const all = { ...actions, ...Object.fromEntries(catalog.plugins.map(plugin => [plugin.key, plugin.title])) };
    const selector = select(key + '.kind', 'Aktion', row.kind === 'plugin' ? row.key : row.kind, all);
    let params = '';
    if (row.kind === 'message') params = select(key + '.channelId', 'Textkanal', row.channelId, choices(catalog.channels, 'Bitte wählen')) +
        input(key + '.text', 'Nachricht ohne Links oder Erwähnungen', row.text);
    if (row.kind === 'role') params = select(key + '.roleId', 'Sichere Rolle nach Teilnahme', row.roleId, choices(catalog.roles, 'Bitte wählen'));
    if (row.kind === 'feedback') params = catalog.feedback ? '<p>Teilnehmer erhalten die Anfrage im Posteingang.</p>' :
        '<p>Das Feedback-Plugin ist nicht verfügbar.</p>';
    if (row.kind === 'plugin') params = parameters(key, row, catalog.plugins.find(item => item.key === row.key));
    return `<fieldset class="mb-3"><legend class="h6">Schritt ${index + 1}</legend>${selector}${params}
        <div class="d-flex flex-wrap gap-2">
           ${index ? `<button class="btn btn-secondary btn-sm" data-click="moveRuleAction" data-index="${index}" data-dir="-1">Nach oben</button>` : ''}
           ${index + 1 < count ? `<button class="btn btn-secondary btn-sm" data-click="moveRuleAction" data-index="${index}" data-dir="1">Nach unten</button>` : ''}
           <button class="btn btn-ghost btn-sm" data-click="removeRuleAction" data-index="${index}">Schritt entfernen</button>
        </div></fieldset>`;
}

export function renderRuleEditor({ rule, example, catalog }) {
    const { trigger } = rule;
    return `<div class="glass-card p-3 text-break"><h3 class="h5">Regel bearbeiten</h3>
        <p id="rule-sentence">${esc(ruleSentence(rule, catalog))}</p>
        ${input('title', 'Name', rule.title)}
        ${select('eventId', 'Termin', rule.eventId, choices(catalog.events, 'Alle Termine'))}
        ${select('trigger.kind', 'Auslöser', trigger.kind, triggers)}
        ${trigger.kind === 'remaining' ? input('trigger.hours', 'Stunden vor Beginn', trigger.hours, 'number') : ''}
        ${['accepted', 'completed'].includes(trigger.kind) ? input('trigger.count', 'Anzahl', trigger.count, 'number') : ''}
        <h4 class="h6 mt-4">Bedingungen</h4>
        ${rule.conditions.map(condition).join('')}
        ${rule.conditions.length < 8 ? '<button class="btn btn-secondary" data-click="addRuleCondition">Bedingung hinzufügen</button>' : ''}
        <h4 class="h6 mt-4">Aktionen in Reihenfolge</h4>
        ${rule.actions.map((row, i) => action(row, i, catalog, rule.actions.length)).join('')}
        ${rule.actions.length < 8 ? '<button class="btn btn-secondary" data-click="addRuleAction">Schritt hinzufügen</button>' : ''}
        <h4 class="h6 mt-4">Mit Beispieldaten testen</h4>
        <div class="row gx-3">
          <div class="col-md-6">${input('example.accepted', 'Zusagen', example.accepted, 'number')}</div>
          <div class="col-md-6">${input('example.remainingHours', 'Reststunden', example.remainingHours, 'number')}</div>
          <div class="col-md-6">${input('example.completed', 'Teilnahmen', example.completed, 'number')}</div>
          <div class="col-md-6">${select('example.ended', 'Event beendet', example.ended, yesNo, true)}</div>
        </div>
        <button class="btn btn-secondary" data-click="testAutomation">Ohne Versand testen</button>
        <div role="status" id="rule-plan" class="my-3" tabindex="-1"></div>
        <p class="text-secondary">Beim Speichern wird die Regel pausiert. Die Aktivierung bestätigst du anschließend in der Liste.</p>
        <div class="d-flex gap-2 flex-wrap">
            <button class="btn btn-primary" data-click="saveAutomation">Regel speichern</button>
            <button class="btn btn-ghost" data-click="closeRuleEditor">Zur Liste</button>
        </div>
    </div>`;
}

const steps = list => `<ol>${list.map((step, i) => `<li>${esc(actions[step.kind] || (step.kind === 'plugin' ? 'Plugin-Aktion' : 'Regel'))}
    · ${states[step.state]} ${esc(step.message)}</li>`).join('')}</ol>`;

export function renderRulePlan(plan) {
    const state = ok => ok ? 'Erfüllt' : 'Übersprungen';
    return `<p>Auslöser · ${state(plan.trigger)}</p>
        ${plan.conditions.map((ok, i) => `<p>Bedingung ${i + 1} · ${state(ok)}</p>`).join('')}${steps(plan.steps)}`;
}

export function renderRuleList({ templates, rules, catalog }) {
    return `<h3 class="h5">Mit einer Vorlage beginnen</h3><div class="d-flex gap-2 flex-wrap mb-4">
        ${templates.map((item, index) => `<button class="btn btn-secondary text-wrap" data-click="openRuleTemplate" data-index="${index}">
            ${esc(item.rule.title)}</button>`).join('')}</div>
        <h3 class="h5">Eigene Regeln</h3>
        ${rules.map((item, i) => {
            const last = item.history[0];
            const name = catalog.events.find(row => row.id === item.rule.eventId)?.title;
            return `<article class="glass-card p-3 mb-3 text-break"><h4 class="h5">${esc(item.rule.title)} · ${item.active ? 'Aktiv' : 'Pausiert'}</h4>
                <p>${esc(item.rule.eventId ? name || 'Termin nicht verfügbar' : 'Alle Termine')} · ${esc(ruleSentence(item.rule, catalog))}</p>
                <p>${last ? 'Letzter Lauf · ' + new Date(last.updatedAt).toLocaleString('de-DE') + ' · ' + states[last.state] : 'Noch kein Lauf'}</p>
                ${last ? `<details class="mb-3"><summary>Laufprotokoll</summary>${item.history.map(row =>
                    `<h5 class="h6 mt-2">${new Date(row.updatedAt).toLocaleString('de-DE')} · ${states[row.state]}</h5>${steps(row.steps)}`).join('')}</details>` : ''}
                <div class="d-flex gap-2 flex-wrap">
                  <button class="btn btn-secondary" data-click="editAutomation" data-index="${i}">Bearbeiten</button>
                  <button class="btn btn-primary" data-click="toggleAutomation" data-index="${i}">${item.active ? 'Pausieren' : 'Aktivieren'}</button>
                  <button class="btn btn-outline-danger" data-click="deleteAutomation" data-index="${i}">Löschen</button>
                </div></article>`;
        }).join('') || '<p>Es sind noch keine Regeln gespeichert.</p>'}`;
}
