/**
 * Maintenance mode and panic mode.
 */
import { state } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { showToast } from '../core/ui.js';

// Same picker as the event wizard and the polls (German, 24 h). `static` keeps the
// calendar inside the dialog: appended to <body>, the dialog's focus trap would
// take the focus away from the hour and minute fields. No `allowInput`: with it a click
// outside the calendar re-reads the text field and drops an hour typed in the calendar.
// "Leeren" (clearMaintenanceDate) empties a field (empty = no start / no end).
const PICKER_CONFIG = { enableTime: true, dateFormat: 'Y-m-d H:i', time_24hr: true, locale: 'de', static: true };
const DATE_FORMAT = { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' };
const DEFAULT_PLANNED_TEXT = 'Geplante Wartungsarbeiten';

let startPicker = null;
let endPicker = null;

/**
 * The start and end pickers of the maintenance dialog, created on first use.
 *
 * @returns {{ start: Object, end: Object }} -> flatpickr instances.
 */
export function maintenancePickers() {
    if (!startPicker) startPicker = flatpickr('#maint-planned-start', PICKER_CONFIG);
    if (!endPicker) endPicker = flatpickr('#maint-planned-end', PICKER_CONFIG);
    return { start: startPicker, end: endPicker };
}

/** Put a stored date (ISO, or the local time of older versions) into a picker; '' clears it. */
function setPickerDate(picker, value) {
    const date = value ? new Date(value) : null;
    if (date && !Number.isNaN(date.getTime())) picker.setDate(date);
    else picker.clear();
}

/** ISO date of a picker, '' when empty. */
function pickerValue(picker) {
    const date = picker.selectedDates[0];
    return date ? date.toISOString() : '';
}

/** A stored date in German notation without seconds, '' when missing or unreadable. */
function formatMaintenanceDate(value) {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleString('de-DE', DATE_FORMAT) : '';
}

/**
 * Text of the planned-maintenance banner, or null when there is nothing to show
 * (switched off, or the maintenance is already over).
 *
 * @param {Object} data -> Public maintenance status.
 * @param {Date} [now]
 * @returns {string|null}
 */
export function plannedMaintenanceBannerText(data, now = new Date()) {
    if (!data.plannedMaintenance) return null;
    const endDate = data.plannedMaintenanceEnd ? new Date(data.plannedMaintenanceEnd) : null;
    if (endDate && !Number.isNaN(endDate.getTime()) && endDate <= now) return null;
    let text = (data.plannedMaintenanceText || '').trim() || DEFAULT_PLANNED_TEXT;
    const start = formatMaintenanceDate(data.plannedMaintenanceStart);
    const end = formatMaintenanceDate(data.plannedMaintenanceEnd);
    if (start && end) text += ` (${start} — ${end})`;
    else if (start) text += ` (ab ${start})`;
    else if (end) text += ` (bis ${end})`;
    return text;
}


// ═══════════════════════════════════════════════════════════
// MAINTENANCE MODE (Wartungsmodus)
// ═══════════════════════════════════════════════════════════

export async function checkMaintenanceStatus() {
    try {
        const res = await fetch('/api/maintenance/status');
        const data = await res.json();

        const banner = document.getElementById('maintenance-banner');
        const bannerText = document.getElementById('maintenance-banner-text');
        const plannedBanner = document.getElementById('planned-maintenance-banner');
        const plannedText = document.getElementById('planned-maintenance-banner-text');
        const lockdown = document.getElementById('panic-lockdown-overlay');

        // Panic mode lockdown for non-admin users
        if (data.panicMode && (!state.currentUser || !state.currentUser.isAdmin)) {
            lockdown.style.display = 'flex';
            const lockdownMsg = document.getElementById('panic-lockdown-message');
            if (data.warningText) lockdownMsg.textContent = data.warningText;
            return;
        } else {
            lockdown.style.display = 'none';
        }

        // Warning banner
        if (data.warningEnabled && data.warningText) {
            banner.style.display = 'block';
            bannerText.textContent = data.warningText;
        } else {
            banner.style.display = 'none';
        }

        // Planned maintenance banner (also without its own text; gone once the end has passed)
        const plannedBannerText = plannedMaintenanceBannerText(data);
        if (plannedBannerText) {
            plannedBanner.style.display = 'block';
            plannedText.textContent = plannedBannerText;
            // Stack below warning banner if both visible
            plannedBanner.style.top = (data.warningEnabled && data.warningText) ? '96px' : '56px';
        } else {
            plannedBanner.style.display = 'none';
        }
    } catch {
        // Silently fail
    }
}

export async function showMaintenanceModal() {
    try {
        const res = await fetch('/api/admin/maintenance');
        const data = await res.json();

        document.getElementById('maint-warning-enabled').checked = data.warningEnabled;
        document.getElementById('maint-warning-text').value = data.warningText || '';
        document.getElementById('maint-login-disabled').checked = data.loginDisabled;
        document.getElementById('maint-registration-disabled').checked = data.registrationDisabled;
        document.getElementById('maint-planned').checked = data.plannedMaintenance;
        const pickers = maintenancePickers();
        setPickerDate(pickers.start, data.plannedMaintenanceStart);
        setPickerDate(pickers.end, data.plannedMaintenanceEnd);
        document.getElementById('maint-planned-text').value = data.plannedMaintenanceText || '';

        // Show/hide panic mode info
        const panicInfo = document.getElementById('maintenance-panic-active');
        if (data.panicMode) {
            panicInfo.classList.remove('d-none');
            document.getElementById('panic-activated-at').textContent =
                data.panicActivatedAt ? new Date(data.panicActivatedAt).toLocaleString('de-DE') : 'Unbekannt';
            document.getElementById('panic-activated-by').textContent = data.panicActivatedBy || 'Unbekannt';
            document.getElementById('panic-deactivate-password').value = '';
        } else {
            panicInfo.classList.add('d-none');
        }

        const modal = new bootstrap.Modal(document.getElementById('maintenanceModal'));
        modal.show();
    } catch {
        showToast('Fehler beim Laden der Wartungseinstellungen.', 'danger');
    }
}

export async function saveMaintenanceSettings() {
    const pickers = maintenancePickers();
    const plannedMaintenanceStart = pickerValue(pickers.start);
    const plannedMaintenanceEnd = pickerValue(pickers.end);
    if (plannedMaintenanceStart && plannedMaintenanceEnd && plannedMaintenanceEnd <= plannedMaintenanceStart) {
        showToast('Das Ende der Wartung muss nach dem Start liegen.', 'warning');
        return;
    }

    const settings = {
        warningEnabled: document.getElementById('maint-warning-enabled').checked,
        warningText: document.getElementById('maint-warning-text').value,
        loginDisabled: document.getElementById('maint-login-disabled').checked,
        registrationDisabled: document.getElementById('maint-registration-disabled').checked,
        plannedMaintenance: document.getElementById('maint-planned').checked,
        plannedMaintenanceStart,
        plannedMaintenanceEnd,
        plannedMaintenanceText: document.getElementById('maint-planned-text').value
    };

    try {
        const res = await fetch('/api/admin/maintenance', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
            body: JSON.stringify(settings)
        });
        const data = await res.json();

        if (res.ok) {
            showToast('Wartungseinstellungen gespeichert.', 'success');
            bootstrap.Modal.getInstance(document.getElementById('maintenanceModal'))?.hide();
            checkMaintenanceStatus();
        } else {
            showToast(data.error || 'Fehler beim Speichern.', 'danger');
        }
    } catch {
        showToast('Netzwerkfehler.', 'danger');
    }
}

export async function activatePanicMode() {
    if (!confirm('⚠️ ACHTUNG: Panic Mode aktiviert einen KOMPLETTEN LOCKDOWN!\n\nAlle Logins und Registrierungen werden sofort gesperrt.\nNur mit dem Admin-Reset-Passwort kann der Lockdown aufgehoben werden.\n\nBist du sicher?')) return;
    if (!confirm('🚨 LETZTE WARNUNG: Dies sperrt das gesamte System sofort!\n\nWirklich fortfahren?')) return;

    try {
        const res = await fetch('/api/admin/maintenance/panic', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken }
        });
        const data = await res.json();

        if (res.ok) {
            showToast('🚨 PANIC MODE AKTIVIERT — System ist gesperrt.', 'danger');
            checkMaintenanceStatus();
        } else {
            showToast(data.error || 'Fehler.', 'danger');
        }
    } catch {
        showToast('Netzwerkfehler.', 'danger');
    }
}

export async function deactivatePanicMode() {
    const password = document.getElementById('panic-deactivate-password').value;
    if (!password) {
        showToast('Bitte Admin-Reset-Passwort eingeben.', 'warning');
        return;
    }

    try {
        const res = await fetch('/api/admin/maintenance/panic/deactivate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
            body: JSON.stringify({ password })
        });
        const data = await res.json();

        if (res.ok) {
            showToast('Panic Mode deaktiviert. System ist wieder normal.', 'success');
            bootstrap.Modal.getInstance(document.getElementById('maintenanceModal'))?.hide();
            checkMaintenanceStatus();
        } else {
            showToast(data.error || 'Falsches Passwort.', 'danger');
        }
    } catch {
        showToast('Netzwerkfehler.', 'danger');
    }
}

registerActions({
    showMaintenanceModal: () => showMaintenanceModal(),
    clearMaintenanceDate: (el) => maintenancePickers()[el.dataset.field === 'end' ? 'end' : 'start'].clear(),
    saveMaintenanceSettings: () => saveMaintenanceSettings(),
    activatePanicMode: () => activatePanicMode(),
    deactivatePanicMode: () => deactivatePanicMode()
});
