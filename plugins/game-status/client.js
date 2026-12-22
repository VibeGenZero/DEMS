/** Read-only member view. No hostnames, tokens or user-selectable connections. */
export function register(ui) {
    const { escapeHtml: esc, emptyState } = ui.helpers;
    const field = id => document.getElementById('game-status-' + id);
    const labels = { online: 'Online', offline: 'Offline', unknown: 'Unbekannt' };
    const colors = { online: 'success', offline: 'secondary', unknown: 'warning' };
    const date = value => new Date(value).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
    let revision = 0, stop;

    function display({ servers }) {
        field('list').innerHTML = servers.map(server => {
            const count = server.players !== undefined ? server.players + (server.capacity !== undefined ? ' von ' + server.capacity : '') + ' Spielern online'
                : server.capacity !== undefined ? server.capacity + ' Plätze' : '';
            const previous = server.state === 'unknown' && server.lastSuccessAt
                ? '<p class="mb-0">Letzte erfolgreiche Prüfung am ' + esc(date(server.lastSuccessAt)) + '</p>' : '';
            return '<div class="' + (servers.length === 1 ? 'col-12' : 'col-12 col-md-6 col-xl-4') + '">' +
                '<article class="glass-card card-padded text-break h-100"><div class="d-flex align-items-center gap-2 flex-wrap">' +
                '<h3 class="h5 mb-0">' + esc(server.name) + '</h3><span class="chip text-' + colors[server.state] + '">' +
                esc(labels[server.state]) + '</span></div>' + (count ? '<p class="mt-2 mb-0">' + esc(count) + '</p>' : '') +
                '<small class="d-block text-secondary mt-2">Geprüft am ' + esc(date(server.checkedAt)) + '</small>' + previous + '</article></div>';
        }).join('') || emptyState({ icon: 'hdd-network', title: 'Noch keine Spielserver', text: 'Das Team hat noch keine Server freigegeben.' });
    }

    async function refresh() {
        const current = ++revision;
        const button = field('refresh');
        button.disabled = true;
        try {
            const snapshot = await ui.api.get('/status');
            if (current !== revision) return;
            display(snapshot);
            field('notice').textContent = '';
        } catch {
            if (current === revision) field('notice').textContent = 'Der Status ist unbekannt. Bitte versuche es erneut.';
        } finally { button.disabled = false; }
    }

    ui.actions.register({ refresh });
    ui.addPage({
        title: 'Spielserver', access: 'member',
        render(container) {
            container.innerHTML = '<div class="d-grid gap-3"><div><div class="page-actions justify-content-between">' +
                '<p class="mb-0 text-secondary">Die Belegung wird höchstens einmal pro Minute abgefragt.</p>' +
                '<button type="button" class="btn btn-secondary" id="game-status-refresh" data-click="p:game-status:refresh">' +
                '<i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Aktualisieren</button></div>' +
                '<div id="game-status-notice" class="text-warning" role="status"></div></div><div class="row g-3" id="game-status-list"></div></div>';
            stop?.();
            stop = ui.api.watch('/status', {
                revision: () => revision, ready: () => !field('refresh').disabled, apply: display,
                status: message => { field('notice').textContent = message; }
            });
            return refresh();
        },
        leave() { revision++; stop?.(); }
    });
}
