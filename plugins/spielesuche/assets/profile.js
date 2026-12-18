// Keep unsaved selections local while the board polls for changes.
export function profileControls(ui, field) {
    const { escapeHtml: esc, avatar, showToast } = ui.helpers;
    const selected = { watch: [], squad: [] };
    const results = { watch: [], squad: [] };
    let catalog = [];
    let timer;
    let generation = 0;
    const portrait = member => avatar({ name: member.name, url: member.avatar, size: 'sm' });
    function render(key, list, remove) {
        field(key + (remove ? '-selected' : '-results')).innerHTML = list.map((item, index) =>
            `<button type="button" class="btn btn-sm btn-outline-secondary" data-click="p:spielesuche:pick"
                data-key="${key}" data-index="${index}" data-mode="${remove ? 'remove' : 'add'}"
                aria-label="${esc(item.name)} ${remove ? 'entfernen' : 'hinzufügen'}">
                ${key === 'squad' ? portrait(item) : ''}${esc(item.name)}
                <i class="bi bi-${remove ? 'x-lg' : 'plus-lg'}" aria-hidden="true"></i></button>`
        ).join('');
    }
    function matches(key, entries) {
        results[key] = entries.filter(item => !selected[key].some(s => s.id === item.id));
        render(key, results[key], false);
    }
    function find(el) {
        const term = el.value.trim();
        if (el === field('watch')) {
            const names = catalog.filter(name => name.toLowerCase().includes(term.toLowerCase()));
            if (term && !term.includes(',') && !names.some(n => n.toLowerCase() === term.toLowerCase())) names.push(term);
            matches('watch', (term ? names : names.slice(0, 5)).map(name => ({ name, id: name.toLowerCase() })));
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
    }
    function stop() {
        clearTimeout(timer);
        generation++;
    }
    function refresh(data, initial) {
        catalog = data.presets.map(p => p.game);
        if (initial) {
            selected.watch = data.watch.split(',').map(s => s.trim()).filter(Boolean).map(name => ({ name, id: name.toLowerCase() }));
            selected.squad = data.squadMembers;
            for (const key of ['watch', 'squad']) render(key, selected[key], true);
            field('identity').innerHTML = avatar({ name: ui.user.name, url: ui.user.avatar, size: 'lg' }) + '<strong>' + esc(ui.user.name) + '</strong>';
            find(field('watch'));
        }
        field('leaders').innerHTML = data.rankings.map((rows, i) => {
            const label = ['Spielleitung', 'Teilnahmen', 'Ruf'][i];
            return `<div class="card sg-box"><h4>${label}</h4>${rows.length ?
                `<table class="sg-table"><thead><tr><th>Platz</th><th>Mitglied</th><th>${['Runden','Spiele','Punkte'][i]}</th></tr></thead>
                <tbody>${rows.map((r,j) => `<tr><td>${j+1}</td><td><span class="sg-identity">${portrait(r)}${esc(r.name)}</span></td><td>${r.value}</td></tr>`).join('')}</tbody></table>`
                : '<p>Noch keine Einträge.</p>'}</div>`;
        }).join('');
    }
    return { refresh, stop, pick, find, serialize: key => selected[key].map(item => key === 'watch' ? item.name : item.id).join(',') };
}
