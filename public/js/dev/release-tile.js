/**
 * Tile "Neu in <Version>" of the dev panel: the news of the latest release
 * (updates.json) and, below each, dev actions that make it visible in mock
 * mode. A new release adds its entry to RELEASE_ACTIONS.
 */
import { registerActions } from '../core/actions.js';
import { checkMaintenanceStatus } from '../admin/maintenance.js';
import { refreshServiceStatus } from '../core/service-status.js';
import { escapeHtml, markdownPreview, showToast } from '../core/ui.js';
import { devApi, hidePanel, refreshTile } from './panel.js';

const SWITCH_STATES = [['ok', 'ok'], ['degraded', 'gestört'], ['down', 'ausgefallen']];
const STATE_CHIP = { ok: 'chip-success', degraded: 'chip-warning', down: 'chip-danger', unknown: 'chip-info', off: 'chip-info' };

function renderServiceSwitches(devState) {
    const rows = devState.services.services.map(service => {
        const simulated = devState.simulations[service.id] || 'ok';
        const buttons = SWITCH_STATES.map(([value, label]) => `<button type="button" class="btn btn-sm ${value === simulated ? 'btn-primary active' : 'btn-ghost'}" data-click="devSimulate" data-service="${escapeHtml(service.id)}" data-state="${value}">${label}</button>`).join('');
        return `<div class="dev-service-row" data-service="${escapeHtml(service.id)}">
            <span class="dev-service-name">${escapeHtml(service.label)} <span class="chip chip-sm ${STATE_CHIP[service.state] || 'chip-info'}">${escapeHtml(service.state)}</span></span>
            <span class="dev-tile-row">${buttons}</span>
          </div>`;
    }).join('');
    return `${rows}<div class="dev-tile-row"><button type="button" class="btn btn-sm btn-secondary" data-click="devCheckServices"><i class="bi bi-arrow-repeat" aria-hidden="true"></i> Jetzt prüfen</button></div>`;
}

function renderMaintenance(devState) {
    const { plannedMaintenance, plannedMaintenanceStart, plannedMaintenanceEnd } = devState.maintenance;
    const status = plannedMaintenance
        ? `<p class="dev-tile-note">Wartung geplant: ${escapeHtml(new Date(plannedMaintenanceStart).toLocaleString('de-DE'))} bis ${escapeHtml(new Date(plannedMaintenanceEnd).toLocaleString('de-DE'))}</p>`
        : '<p class="dev-tile-note">Keine Wartung geplant</p>';
    return `${status}<div class="dev-tile-row">
        <button type="button" class="btn btn-sm btn-secondary" data-click="devMaintenance" data-minutes="2">Wartung in 2 Min (30 Min)</button>
        <button type="button" class="btn btn-sm btn-secondary" data-click="devMaintenance" data-minutes="0">Wartung jetzt (30 Min)</button>
        <button type="button" class="btn btn-sm btn-ghost" data-click="devEndMaintenance">Wartung beenden</button>
      </div>`;
}

const openButton = (hash, label) => () => `<div class="dev-tile-row"><button type="button" class="btn btn-sm btn-secondary" data-click="devOpenHash" data-hash="${hash}">${label}</button></div>`;

/** Version -> news index -> render(devState) of its actions. */
const RELEASE_ACTIONS = {
    '4.0.0-beta.2.2': {
        0: openButton('#news', 'Neuigkeiten öffnen')
    },
    '4.0.0-beta.2.1': {
        0: openButton('#news', 'Neuigkeiten öffnen')
    },
    '3.8.0': {
        0: renderServiceSwitches,
        1: openButton('#system', 'System › Übersicht öffnen (Admin)'),
        2: renderMaintenance
    },
    '3.9.0': {
        0: openButton('#p/spielesuche', 'Spielersuche öffnen'),
        1: openButton('#p/spielesuche', 'Spielersuche öffnen (Tab „Spielprofil“)'),
        2: openButton('#system/plugins', 'System › Plugins öffnen (Admin)'),
        3: openButton('#system/privacy', 'System › Datenschutz öffnen (Admin)')
    },
    '3.9.1': {
        0: openButton('#news', 'Neuigkeiten öffnen')
    },
    '4.0.0-beta.2': {
        0: openButton('#p/spielesuche', 'Spielersuche öffnen'),
        1: openButton('#p/support-tickets', 'Support öffnen (bei aktivem Plugin)'),
        2: openButton('#p/event-submissions', 'Eventvorschläge öffnen'),
        3: openButton('#p/event-feedback', 'Feedback öffnen'),
        4: openButton('#p/custom-design', 'Design anpassen (Admin)')
    },
    '4.0.0-beta.1': {
        0: openButton('#home', 'Persönliche Startseite öffnen'),
        1: openButton('#website/editor', 'Website bearbeiten (Redaktion)'),
        2: openButton('#event-management', 'Eigene Veranstaltungen verwalten'),
        3: openButton('#profile', 'App und Geräte im Profil öffnen'),
        4: openButton('#management', 'Verwaltung öffnen (Admin)')
    },
    '3.10.0': {
        0: openButton('#p/spielesuche', 'Spielersuche öffnen (Verwaltung für Admins)'),
        1: openButton('#p/spielesuche', 'Spielersuche öffnen (Rundenkarten)')
    }
};

async function renderRelease() {
    const { status, data } = await devApi('GET', '/api/dev/state');
    if (status !== 200) throw new Error((data && data.error) || 'Dev-Zustand nicht geladen.');
    const { release } = data;
    if (!release) return '<p class="dev-tile-note">Keine Releases in updates.json</p>';
    const actions = RELEASE_ACTIONS[release.version];
    const news = release.news.map((item, index) => {
        const render = actions && actions[index];
        return `<article class="dev-release-item">
            <h4 class="dev-release-title">${escapeHtml(item.title)}</h4>
            <p class="dev-tile-note">${escapeHtml(markdownPreview(item.content))}</p>
            ${render ? render(data) : ''}
          </article>`;
    }).join('');
    const empty = actions ? '' : '<p class="dev-tile-note">Keine Dev-Aktionen hinterlegt</p>';
    return `<p class="dev-tile-label">Version ${escapeHtml(release.version)} vom ${escapeHtml(release.date)}</p>${empty}${news}`;
}

// The title names the version, so it is set after the first load
export const RELEASE_TILES = [
    { id: 'release', title: 'Neu in dieser Version', icon: 'stars', wide: true, render: renderRelease, mount: nameVersion }
];

function nameVersion(body) {
    const label = body.querySelector('.dev-tile-label');
    const version = label ? label.textContent.match(/Version (\S+)/) : null;
    const title = body.closest('.dev-tile').querySelector('.dev-tile-title');
    if (version && title) title.lastChild.textContent = ` Neu in ${version[1]}`;
}

/** Run a dev request, report a failure, redraw the tile. */
async function act(method, path, body, after) {
    const { status, data } = await devApi(method, path, body);
    if (status !== 200) showToast((data && data.error) || 'Dev-Aktion fehlgeschlagen.', 'danger');
    else if (after) await after();
    await refreshTile('release');
}

registerActions({
    devSimulate: (el) => act('PUT', `/api/dev/services/${encodeURIComponent(el.dataset.service)}`, { state: el.dataset.state }, refreshServiceStatus),
    devCheckServices: () => act('POST', '/api/dev/services/check', undefined, refreshServiceStatus),
    devMaintenance: (el) => act('POST', '/api/dev/maintenance', { startInMinutes: Number(el.dataset.minutes), durationMinutes: 30 }, checkMaintenanceStatus),
    devEndMaintenance: () => act('DELETE', '/api/dev/maintenance', undefined, checkMaintenanceStatus),
    devOpenHash: async (el) => {
        await hidePanel();
        location.hash = el.dataset.hash;
    }
});
