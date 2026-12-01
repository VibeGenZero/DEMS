/**
 * Card „Boot-Screen“ in System › Server (design 2026-12-01): what the dots of
 * the boot screen form — DEM_SYSTEM, the Discord server name or an own text.
 * Saved without the reset password (GET/PUT /api/admin/boot-text).
 */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { showToast } from '../core/ui.js';

const MODES = ['dems', 'server', 'custom'];
const LOAD_ERROR = 'Die Einstellung für den Boot-Screen konnte nicht geladen werden.';
const SAVE_ERROR = 'Die Einstellung für den Boot-Screen konnte nicht gespeichert werden.';

const radio = (mode) => document.getElementById(`boot-text-mode-${mode}`);
const textField = () => document.getElementById('boot-text-custom');

/** The chosen mode; DEM_SYSTEM when none is checked. */
function chosenMode() {
    return MODES.find(mode => radio(mode)?.checked) || 'dems';
}

/** The text field is only for „Eigener Text“. */
function bootTextModeChanged() {
    const field = textField();
    if (field) field.disabled = chosenMode() !== 'custom';
}

/**
 * Show the stored choice (called by showSystemSection with the other loaders).
 *
 * @returns {Promise<void>}
 */
export async function loadBootTextCard() {
    const note = document.getElementById('boot-text-note');
    if (note) note.textContent = '';
    try {
        const res = await fetch('/api/admin/boot-text');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { mode, customText } = await res.json();
        for (const each of MODES) {
            const input = radio(each);
            if (input) input.checked = each === (MODES.includes(mode) ? mode : 'dems');
        }
        // A property, never markup: the text may contain anything an admin typed
        const field = textField();
        if (field) field.value = customText || '';
        bootTextModeChanged();
    } catch {
        // In the card, not as a toast: the System page loads several cards at once
        if (note) note.textContent = LOAD_ERROR;
    }
}

async function saveBootText() {
    try {
        const res = await fetch('/api/admin/boot-text', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
            body: JSON.stringify({ mode: chosenMode(), customText: String(textField()?.value || '') })
        });
        const data = await res.json();
        if (!res.ok) return showToast(data.error || SAVE_ERROR, 'danger');
        showToast('Boot-Screen gespeichert. Er zeigt den neuen Text beim nächsten Start.', 'success');
    } catch {
        showToast(SAVE_ERROR, 'danger');
    }
}

registerActions({ bootTextModeChanged, saveBootText });
