// Administration: reports, bans, statistics and the member picked for bans and data requests.
import { icon, kit } from './views.js';

const row = (helpers, member, body, actions) =>
    `<div class="sg-person">${helpers.avatar({ name: member.name, url: member.avatar, size: 'sm' })}<span class="sg-person-name">${body}</span>
        <span class="sg-actions">${actions}</span></div>`;

export function reportsView(inbox, helpers) {
    const { escapeHtml: esc } = helpers;
    const { button } = kit(esc);
    if (!inbox.length) return '<p>Keine Meldungen.</p>';
    return [...inbox].sort((a, b) => String(b.created).localeCompare(String(a.created))).map((r) => row(helpers, r,
        `<span class="sg-line"><strong>${esc(r.name)}</strong><span class="chip chip-sm">${esc(r.kind)}</span>${
            r.resolved ? '<span class="chip chip-sm chip-success">Erledigt</span>' : ''}</span>
         <small>${esc(r.text)}</small><small>${new Date(r.created).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</small>`,
        (r.resolved ? '' : button('resolve', 'Erledigt', r.id)) + button('deleteReport', 'Löschen', r.id, 'ghost'))).join('');
}

export function bansView(bans, helpers) {
    const { escapeHtml: esc } = helpers;
    const { button } = kit(esc);
    if (!bans.length) return '<p>Keine Sperren.</p>';
    return bans.map((b) => row(helpers, b, `<strong>${esc(b.name)}</strong>${b.reason ? `<small>${esc(b.reason)}</small>` : ''}`,
        button('unlock', 'Entsperren', b.userId))).join('');
}

export function statisticsView(stats, helpers) {
    const { escapeHtml: esc } = helpers;
    const bars = (heading, rows) => {
        const top = Math.max(1, ...rows.map(([, n]) => n));
        return `<section class="sg-stack sg-block"><h4>${heading}</h4>${rows.length ? `<ul class="sg-bars">${rows.map(([key, n]) =>
            `<li><span>${esc(String(key))}</span><span class="sg-bar"><span class="sg-bar-fill" data-style-width="${Math.round((n / top) * 100)}"></span></span><strong>${n}</strong></li>`
        ).join('')}</ul>` : '<p>Noch keine Daten.</p>'}</section>`;
    };
    return `<div class="sg-figures"><span><strong>${stats.total}</strong> Runden</span><span><strong>${stats.average}</strong> Spieler im Schnitt</span>
        <span><strong>${stats.maximum}</strong> höchstens</span></div>` +
        bars('Spiele', stats.games) + bars('Plattformen', stats.platforms) +
        bars('Startzeiten (UTC)', stats.hours.map(([hour, n]) => [hour + ' Uhr', n]));
}

export function adminControls(ui, field) {
    const { escapeHtml: esc, avatar, showToast, applyStyleData } = ui.helpers;
    let found = [];
    let chosen = null;
    let timer;
    function renderChosen() {
        field('target-chosen').innerHTML = chosen
            ? `<button type="button" class="btn btn-sm btn-secondary" data-click="p:spielesuche:chooseMember" data-index="-1"
                aria-label="${esc(chosen.name)} abwählen">${avatar({ name: chosen.name, url: chosen.avatar, size: 'sm' })}${esc(chosen.name)}${icon('x-lg')}</button>`
            : '<p class="sg-muted">Noch kein Mitglied gewählt.</p>';
    }
    function findMember(el) {
        clearTimeout(timer);
        const term = el.value.trim();
        found = [];
        field('target-results').innerHTML = '';
        if (term.length < 2) return;
        timer = setTimeout(async () => {
            try {
                found = await ui.api.get('/members?q=' + encodeURIComponent(term));
                field('target-results').innerHTML = found.length ? found.map((m, i) =>
                    `<button type="button" class="btn btn-sm btn-ghost" data-click="p:spielesuche:chooseMember" data-index="${i}">
                        ${avatar({ name: m.name, url: m.avatar, size: 'sm' })}${esc(m.name)}</button>`).join('')
                    : 'Keine Mitglieder gefunden.';
            } catch (e) {
                showToast(e.message, 'danger');
            }
        }, 240);
    }
    function chooseMember(el) {
        const index = Number(el.dataset.index);
        chosen = index < 0 ? null : found[index];
        field('target').value = '';
        field('target-results').innerHTML = '';
        renderChosen();
    }
    function refresh(data) {
        field('reports').innerHTML = reportsView(data.inbox, ui.helpers);
        field('bans').innerHTML = bansView(data.bans, ui.helpers);
        if (!field('target-chosen').innerHTML) renderChosen();
    }
    async function statistics(days) {
        field('statistics').innerHTML = statisticsView(await ui.api.get('/statistics?days=' + days), ui.helpers);
        applyStyleData(field('statistics'));
    }
    /** Discord id of the picked member, or null after a warning. */
    function target() {
        if (!chosen) showToast('Bitte zuerst ein Mitglied auswählen.', 'warning');
        return chosen?.id || null;
    }
    return { refresh, statistics, findMember, chooseMember, target, stop: () => clearTimeout(timer) };
}
