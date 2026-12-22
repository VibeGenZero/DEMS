/** SDK 1.4. Fixed adapters with no generic request or credential interface. */
const { PluginHttpError } = require('./errors');
const { gameStatusReader, streamReader } = require('./statusSources');

const utc = value => new Date(value).toLocaleString('de-DE', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC';
const labels = { online: 'Online', offline: 'Offline', unknown: 'Unbekannt' };
const empty = () => ({ text: 'Der Spielserver-Status ist derzeit unbekannt.' });

function line(row) {
    const places = row.players !== undefined ? ' · ' + row.players + (row.capacity !== undefined ? '/' + row.capacity : '') + ' Spieler'
        : row.capacity !== undefined ? ' · ' + row.capacity + ' Plätze' : '';
    const last = row.state === 'unknown' && row.lastSuccessAt ? ' · zuletzt erfolgreich ' + utc(row.lastSuccessAt) : '';
    return row.name + ' · ' + labels[row.state] + places + ' · ' + utc(row.checkedAt) + last;
}

/**
 * @param {object} options -> Current manifest, host and fixed configuration. Test injection never enters ctx.
 * @returns {object} -> Permission-checked functions for the two official plugins only.
 */
function createSourcesApi({ id, official, requirePermission, requireOpen, host, env = process.env, request }) {
    let games, streams, block;
    function guard(plugin, args, setup = false) {
        requirePermission(plugin === 'game-status' ? 'game-status:read' : 'streams:read');
        requirePermission('network');
        if (args.length || !official || plugin !== id || (!setup && !host.active?.())) {
            throw new PluginHttpError(403, 'Diese Statusquelle ist nicht freigegeben.');
        }
    }

    return Object.freeze({
        publicGameStatus(...args) {
            requireOpen();
            guard('game-status', args, true);
            requirePermission('site:publish');
            games ||= gameStatusReader(env, { request });
            if (!games.publicEnabled || block) return;
            block = { kind: 'site', access: 'public', id: 'servers', pluginId: id, key: 'plugin:game-status:servers',
                title: 'Spielserver', content: empty() };
            host.registerSurface(block);
            host.disableCallbacks.push(() => { block.content = empty(); games = undefined; });
        },
        async gameStatus(...args) {
            guard('game-status', args);
            games ||= gameStatusReader(env, { request });
            const { servers } = await games.read();
            guard('game-status', args);
            if (block) {
                const approved = servers.filter(row => row.public);
                const content = approved.length ? { text: 'Freigegebene Spielserver', items: approved.map(line) } : empty();
                if (JSON.stringify(content) !== JSON.stringify(block.content)) {
                    block.content = content;
                    block.validUntil = Date.now() + 6 * 60000;
                    require('../utils/siteSignals').signalSite();
                }
            }
            return { servers: servers.map(row => ({ ...row, text: line(row) })) };
        },
        async streams(...args) {
            guard('streaming', args);
            streams ||= streamReader(env, { request });
            const value = await streams.read();
            guard('streaming', args);
            return value;
        }
    });
}

module.exports = { createSourcesApi };
