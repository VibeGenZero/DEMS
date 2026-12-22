/** The host reads only operator-approved sources and publishes an optional static public projection. */
exports.register = function register(ctx) {
    ctx.surfaces.navigation({ id: 'servers', access: 'member', title: 'Spielserver', icon: 'bi-hdd-network' });
    ctx.sources.publicGameStatus();
    ctx.routes.get('/status', { access: 'member' }, async ({ query }) => {
        if (Object.keys(query).length) throw ctx.httpError(400, 'Es können keine eigenen Ziele abgefragt werden.');
        return ctx.sources.gameStatus();
    });
    ctx.hooks.on('clock.tick', () => ctx.sources.gameStatus());
    ctx.surfaces.dashboard({
        id: 'status', title: 'Spielserver', access: 'member', page: 'status',
        async provide() {
            let timer;
            try {
                const snapshot = await Promise.race([
                    ctx.sources.gameStatus(), new Promise(resolve => { timer = setTimeout(resolve, 600); })
                ]);
                if (!snapshot) return { text: 'Der Status ist noch unbekannt. Die Prüfung läuft.' };
                const { servers } = snapshot;
                return servers.length ? { text: 'Die zuletzt geprüfte Belegung', items: servers.map(server => server.text) }
                    : { text: 'Es sind noch keine Spielserver freigegeben.' };
            } finally { clearTimeout(timer); }
        }
    });
};
