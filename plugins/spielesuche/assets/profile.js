// Profile page: one form saved at once. Unsaved changes stay while the board polls.
import { icon } from './views.js';
import { scheduleControls } from './schedule.js';

/**
 * Split stored gamertags ("Steam: a · PSN: b") into the platform fields; parts
 * of other platforms and free text are kept so a save does not drop them.
 *
 * @param {string} tags -> Stored text.
 * @param {string[]} platforms -> Field labels.
 * @returns {{ values: string[], rest: string[] }}
 */
export function splitTags(tags, platforms) {
    const values = platforms.map(() => '');
    const rest = [];
    for (const part of String(tags || '').split('·').map((s) => s.trim()).filter(Boolean)) {
        const match = part.match(/^([^:]+):\s*(.+)$/);
        const index = match ? platforms.findIndex((p) => p.toLowerCase() === match[1].trim().toLowerCase()) : -1;
        if (index >= 0 && !values[index]) values[index] = match[2].trim();
        else rest.push(part);
    }
    return { values, rest };
}

/** Inverse of splitTags: filled fields first, then the kept parts. */
export function joinTags(values, platforms, rest = []) {
    const filled = platforms.map((p, i) => (String(values[i] || '').trim() ? p + ': ' + String(values[i]).trim() : '')).filter(Boolean);
    return [...filled, ...rest].join(' · ');
}

export function profileControls(ui, field) {
    const { escapeHtml: esc, avatar, showToast, applyStyleData } = ui.helpers;
    const schedule = scheduleControls(ui, field, markDirty);
    const selected = { watch: [], squad: [] };
    const results = { watch: [], squad: [] };
    let catalog = [];
    let platforms = [];
    let rest = [];
    let dirty = false;
    let timer;
    let generation = 0;
    const portrait = (member) => avatar({ name: member.name, url: member.avatar, size: 'sm' });

    function render(key, list, remove) {
        field(key + (remove ? '-selected' : '-results')).innerHTML = list.map((item, index) =>
            `<button type="button" class="btn btn-sm btn-${remove ? 'secondary' : 'ghost'}" data-click="p:spielesuche:pick"
                data-key="${key}" data-index="${index}" data-mode="${remove ? 'remove' : 'add'}"
                aria-label="${esc(item.name)} ${remove ? 'entfernen' : 'hinzufügen'}">
                ${key === 'squad' ? portrait(item) : ''}${esc(item.name)}${icon(remove ? 'x-lg' : 'plus-lg')}</button>`
        ).join('');
    }
    function matches(key, entries) {
        results[key] = entries.filter((item) => !selected[key].some((s) => s.id === item.id));
        render(key, results[key], false);
    }
    function stop() {
        clearTimeout(timer);
        generation++;
    }
    function find(el) {
        const term = el.value.trim();
        if (el === field('watch')) {
            const names = catalog.filter((name) => name.toLowerCase().includes(term.toLowerCase()));
            if (term && !term.includes(',') && !names.some((n) => n.toLowerCase() === term.toLowerCase())) names.push(term);
            matches('watch', (term ? names : names.slice(0, 5)).map((name) => ({ name, id: name.toLowerCase() })));
            return;
        }
        stop();
        matches('squad', []);
        if (term.length < 2) return;
        const current = generation;
        timer = setTimeout(async () => {
            try {
                const rows = await ui.api.get('/members?q=' + encodeURIComponent(term));
                if (current !== generation) return;
                matches('squad', rows);
                if (!results.squad.length) field('squad-results').textContent = 'Keine weiteren Mitglieder gefunden.';
            } catch (e) {
                if (current === generation) showToast(e.message, 'danger');
            }
        }, 240);
    }
    function markDirty() {
        dirty = true;
        field('dirty').textContent = 'Ungespeicherte Änderungen';
    }
    function pick(el) {
        const { key, index, mode } = el.dataset;
        const list = selected[key];
        if (mode === 'remove') list.splice(Number(index), 1);
        else {
            const max = key === 'watch' ? 20 : 10;
            if (list.length >= max) return showToast('Maximal ' + max + ' Einträge möglich.', 'warning');
            list.push(results[key][index]);
        }
        render(key, list, true);
        field(key).value = '';
        find(field(key));
        markDirty();
    }
    function chooseColor(hex) {
        field('color').value = hex;
        for (const swatch of field('colors').querySelectorAll('[data-color]')) {
            swatch.setAttribute('aria-pressed', String(swatch.dataset.color.toLowerCase() === hex.toLowerCase()));
        }
    }
    function swatch(el) {
        chooseColor(el.dataset.color);
        markDirty();
    }
    function customColor() {
        chooseColor(field('color').value);
        markDirty();
    }
    // Fill the form from the server; skipped while the member has unsaved changes.
    function fill(data) {
        platforms = data.platforms;
        const split = splitTags(data.profile.tags, platforms);
        rest = split.rest;
        field('tag-fields').innerHTML = platforms.map((label, i) =>
            `<label>${esc(label)}<input class="form-control" id="sg-tag-${i}" maxlength="30" autocomplete="off" value="${esc(split.values[i])}" data-input="p:spielesuche:dirty"></label>`
        ).join('') + (rest.length ? `<p class="sg-muted">Weitere Angaben bleiben erhalten: ${esc(rest.join(' · '))}</p>` : '');
        field('showTags').checked = !!data.profile.showTags;
        field('showStats').checked = data.profile.showStats !== false;
        field('colors').innerHTML = data.colors.map((c) =>
            `<button type="button" class="sg-swatch" data-click="p:spielesuche:swatch" data-color="${esc(c.hex)}"
                data-style-background="${esc(c.hex)}" title="${esc(c.name)}" aria-label="${esc(c.name)}" aria-pressed="false"></button>`
        ).join('');
        applyStyleData(field('colors'));
        chooseColor(data.profile.color || '#1ABC9C');
        selected.watch = data.watch.split(',').map((s) => s.trim()).filter(Boolean).map((name) => ({ name, id: name.toLowerCase() }));
        selected.squad = [...data.squadMembers];
        for (const key of ['watch', 'squad']) render(key, selected[key], true);
        find(field('watch'));
        field('role-card').hidden = !data.role;
        schedule.fill(data.availability);
        dirty = false;
        field('dirty').textContent = '';
    }
    function summary(data) {
        const { stats, score } = data.summary;
        const figure = (value, label) => `<span><strong>${esc(String(value))}</strong> ${label}</span>`;
        field('identity').innerHTML = avatar({ name: ui.user.name, url: ui.user.avatar, size: 'lg' }) + '<strong>' + esc(ui.user.name) + '</strong>';
        field('summary').innerHTML = [
            figure(score, 'Ruf'),
            stats && figure(stats.hosted, 'Runden geleitet'),
            stats && figure(stats.joined, 'Teilnahmen'),
            stats?.favorites?.length && `<span class="sg-muted">Am liebsten: ${esc(stats.favorites.slice(0, 3).map((f) => f.game).join(', '))}</span>`
        ].filter(Boolean).join('');
    }
    function rankings(data) {
        field('leaders').innerHTML = data.rankings.map((rows, i) => {
            const label = ['Spielleitung', 'Teilnahmen', 'Ruf'][i];
            return `<div class="glass-card card-padded sg-box"><h4>${label}</h4>${rows.length
                ? `<table class="sg-table"><thead><tr><th>Platz</th><th>Mitglied</th><th>${['Runden', 'Spiele', 'Punkte'][i]}</th></tr></thead>
                <tbody>${rows.map((r, j) => `<tr><td>${j + 1}</td><td><span class="sg-identity">${portrait(r)}${esc(r.name)}</span></td><td>${r.value}</td></tr>`).join('')}</tbody></table>`
                : '<p>Noch keine Einträge.</p>'}</div>`;
        }).join('');
    }
    function refresh(data, initial) {
        catalog = data.presets.map((p) => p.game);
        summary(data);
        rankings(data);
        schedule.render(data, initial);
        if (initial || !dirty) fill(data);
    }
    function collect() {
        return {
            action: 'saveProfile',
            availability: schedule.collect(),
            tags: joinTags(platforms.map((_, i) => field('tag-' + i).value), platforms, rest),
            showTags: field('showTags').checked,
            showStats: field('showStats').checked,
            color: field('color').value,
            watch: selected.watch.map((item) => item.name).join(','),
            squad: selected.squad.map((item) => item.id).join(',')
        };
    }
    function saved() {
        dirty = false;
        field('dirty').textContent = '';
    }
    return { refresh, stop, pick, find, swatch, customColor, markDirty, collect, saved, schedule };
}
