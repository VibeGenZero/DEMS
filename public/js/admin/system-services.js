/**
 * Card "Dienste" of System › Übersicht: state of Discord login, Discord API, bot,
 * database and AI with detail and "seit …" (GET /api/admin/system/service-status),
 * "Jetzt prüfen" runs every check at once.
 */
import { registerActions } from '../core/actions.js';
import { refreshServiceStatus } from '../core/service-status.js';
import { state } from '../core/state.js';
import { escapeHtml, showToast } from '../core/ui.js';

const STATE_CHIPS = {
    ok: { text: 'in Ordnung', tone: 'success' },
    degraded: { text: 'eingeschränkt', tone: 'warning' },
    down: { text: 'gestört', tone: 'danger' },
    unknown: { text: 'wird geprüft', tone: '' },
    off: { text: 'nicht eingerichtet', tone: '' }
};

function formatTime(iso) {
    return new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
}

/**
 * HTML of the service rows.
 *
 * @param {Object} status -> answer of the service status endpoints.
 * @returns {string}
 */
export function serviceRowsHtml(status) {
    return (status?.services || []).map(service => {
        const chip = STATE_CHIPS[service.state] || STATE_CHIPS.unknown;
        const facts = [];
        if (service.detail) facts.push(escapeHtml(service.detail));
        // "since" says how long a problem (or the recovery) lasts; not for services never checked
        if (service.since && service.state !== 'off' && service.state !== 'unknown') facts.push(`seit ${escapeHtml(formatTime(service.since))}`);
        if (Number.isFinite(service.latencyMs) && service.state !== 'off') facts.push(`${service.latencyMs} ms`);
        return `<div class="system-status-row system-service-row" data-service="${escapeHtml(service.id)}">
        <span>${escapeHtml(service.label)}${facts.length ? `<br><small class="text-secondary">${facts.join(' · ')}</small>` : ''}</span>
        <span class="chip chip-sm${chip.tone ? ` chip-${chip.tone}` : ''}">${escapeHtml(chip.text)}</span>
    </div>`;
    }).join('');
}

function render(status) {
    document.getElementById('system-service-list').innerHTML = serviceRowsHtml(status);
    document.getElementById('system-service-checked').textContent = status?.checkedAt
        ? `Zuletzt geprüft: ${formatTime(status.checkedAt)}`
        : 'Noch nicht geprüft';
}

/**
 * Load the card (opening System › Übersicht).
 *
 * @returns {Promise<void>}
 */
export async function loadServiceStatusCard() {
    try {
        const res = await fetch('/api/admin/system/service-status');
        if (!res.ok) throw new Error('Laden fehlgeschlagen');
        render(await res.json());
    } catch {
        document.getElementById('system-service-list').innerHTML = '<p class="text-secondary mb-0">Der Dienststatus konnte nicht geladen werden.</p>';
    }
}

async function checkServicesNow() {
    const button = document.getElementById('system-service-check');
    button.disabled = true;
    try {
        const res = await fetch('/api/admin/system/service-status/check', {
            method: 'POST',
            headers: { 'X-CSRF-TOKEN': state.csrfToken }
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Die Dienste konnten nicht geprüft werden.');
        render(data);
        // The banner follows the new result right away
        refreshServiceStatus();
    } catch (err) {
        showToast(err.message, 'danger');
    } finally {
        button.disabled = false;
    }
}

registerActions({ checkServicesNow });
