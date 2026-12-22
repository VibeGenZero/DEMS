/** A relative plan can be reused unchanged on every date of a series. */
import { registerActions } from '../core/actions.js';
import { escapeHtml, toggleElement, showToast } from '../core/ui.js';

let timer;

function itemFields(item) {
    return `<fieldset class="border rounded p-2 mb-2" data-point="${escapeHtml(item.id)}">
        <div class="row g-2">
           <label class="col-lg-6">Programmpunkt
             <input class="form-control" name="point-title" maxlength="120" required value="${escapeHtml(item.title)}"></label>
           <label class="col-6 col-lg-3">Beginn (Min.)
             <input class="form-control" type="number" name="point-start" min="0" max="525600" required value="${escapeHtml(String(item.start ?? ''))}"></label>
           <label class="col-6 col-lg-3">Ende (Min.)
             <input class="form-control" type="number" name="point-end" min="1" max="525600" value="${escapeHtml(String(item.end ?? ''))}"></label>
        </div>
        <div class="d-flex flex-wrap gap-2 mt-2">
          <button type="button" class="btn btn-sm btn-secondary" aria-label="Nach oben" data-click="moveProgramPoint" data-dir="up"><i class="bi bi-arrow-up"></i></button>
          <button type="button" class="btn btn-sm btn-secondary" aria-label="Nach unten" data-click="moveProgramPoint" data-dir="down"><i class="bi bi-arrow-down"></i></button>
          <button type="button" class="btn btn-sm btn-outline-danger" data-click="removeProgramPoint">Entfernen</button>
        </div>
    </fieldset>`;
}

export function programEditor(prefix, items = []) {
    return `<details class="my-2" ${items.length ? 'open' : ''}>
        <summary>Ablaufplan</summary>
        <p class="form-text">Alle Zeiten in Minuten nach Eventbeginn. Leer lassen, wenn der Punkt bis zum nächsten Beginn oder Eventende dauert. Ordne die Punkte chronologisch.</p>
        <div id="${prefix}-points">${items.map(itemFields).join('')}</div>
        <button type="button" class="btn btn-sm btn-secondary" data-click="addProgramPoint">Programmpunkt hinzufügen</button>
    </details>`;
}

export function readProgram(prefix) {
    return [...document.querySelectorAll('#' + prefix + '-points [data-point]')].map(row => {
        const input = name => row.querySelector('[name=point-' + name + ']').value;
        return { id: row.dataset.point, title: input('title').trim(), start: input('start') === '' ? null : Number(input('start')),
            ...(input('end') === '' ? {} : { end: Number(input('end')) }) };
    });
}

function notifyChange(el) {
    el.dispatchEvent(new Event('input', { bubbles: true }));
}

function addProgramPoint(button) {
    const rows = button.previousElementSibling;
    if (rows.childElementCount >= 40) return showToast('Höchstens 40 Programmpunkte möglich.', 'warning');
    rows.insertAdjacentHTML('beforeend', itemFields({ id: crypto.randomUUID(), title: '', start: rows.childElementCount ? '' : 0 }));
    rows.lastElementChild.querySelector('input').focus();
    notifyChange(button);
}

function moveProgramPoint(button) {
    const row = button.closest('[data-point]');
    if (button.dataset.dir === 'up') row.previousElementSibling?.before(row);
    else row.nextElementSibling?.after(row);
    button.focus();
    notifyChange(button);
}

function removeProgramPoint(button) {
    const row = button.closest('[data-point]');
    const add = row.parentElement.nextElementSibling;
    row.remove();
    add.focus();
    notifyChange(add);
}

function time(value) {
    return new Date(value).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function programMarkup(timeline, now) {
    const phase = timeline.phases.findLast(item => Date.parse(item.at) <= now)?.label || timeline.phase;
    const next = timeline.phases.length ? timeline.items.find(item => Date.parse(item.startDate) > now) : undefined;
    return `<div class="d-flex align-items-center gap-2 mb-2"><h3 class="mb-0">Ablauf</h3>
        <span class="chip">${escapeHtml(phase)}</span></div>
        <ol class="program-timeline list-unstyled mb-0">${timeline.items.map(item => {
            const current = phase === 'Live' && Date.parse(item.startDate) <= now && now < Date.parse(item.endDate);
            const label = current ? 'Jetzt' : item === next ? 'Als Nächstes' : '';
            return `<li${current ? ' aria-current="step"' : ''}>
              <div class="small text-secondary">${time(item.startDate)} – ${time(item.endDate)}</div>
              ${label ? `<strong>${label} · </strong>` : ''}${escapeHtml(item.title)}</li>`;
        }).join('')}</ol>`;
}

export function stopProgram() {
    clearTimeout(timer);
    timer = null;
}

export function showProgram(timeline) {
    stopProgram();
    if (!timeline?.items.length) return;
    const block = document.getElementById('detail-schedule');
    const now = Date.now();
    block.innerHTML = programMarkup(timeline, now);
    toggleElement(block, true);
    if (!timeline.phases.length) return;
    const boundaries = [...timeline.phases.map(item => item.at), ...timeline.items.flatMap(item => [item.startDate, item.endDate])];
    const next = Math.min(...boundaries.map(Date.parse).filter(value => value > now));
    if (Number.isFinite(next)) timer = setTimeout(() => showProgram(timeline), Math.min(next - now, 2147483647));
}

registerActions({ addProgramPoint, moveProgramPoint, removeProgramPoint });
