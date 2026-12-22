/**
 * Event wizard: steps with their checks, reset/load/collect/save, roles.
 * Opening and closing the page it lives on: editor-page.js.
 * Location field: wizard-location.js; rules: wizard-checks.js; marks: wizard-marks.js;
 * switch "Teilnehmer benachrichtigen": wizard-notify.js; banner upload: wizard-banner.js;
 * series dates (scope choice, locked repeat fields, toast): wizard-series.js;
 * date pickers: wizard-dates.js; role choices: wizard-roles.js.
 */
import { state } from '../core/state.js';
import { ensureDescriptionEditor } from './wizard-description.js';
import { glideTabs } from '../core/tab-glider.js';
import { closeEventEditor, isWideEditor } from './editor-page.js';
import { addFormField, getFormFieldsFromBuilder, getSlotsFromEditor, renderSlotEditor } from './wizard-builders.js';
import { checkWizardStep } from './wizard-checks.js';
import { programEditor, readProgram } from '../events/program.js';
import { showRequirements, readRequirements } from './wizard-requirements.js';
import { clearAllMarks, showStepErrors } from './wizard-marks.js';
import { notifyRequested, rememberLoadedEvent, updateNotifySwitch } from './wizard-notify.js';
import { rememberSeries, savedEventToast, seriesScope, storedRecurringUntil, updateSeriesScope } from './wizard-series.js';
import { cancelWizardPreview, renderWizardPreview } from './wizard-preview.js';
import { updateBannerPreview } from './wizard-banner.js';
import { renderTemplateChooser, resetTemplateChoice, startTemplateChoice } from './wizard-templates.js';
import { loadWizardBotSettings } from './wizard-bot.js';
import { DEADLINE_PICKERS, deadlineValue, ensureDatePickers } from './wizard-dates.js';
import { getSelectedRoles, loadRoles } from './wizard-roles.js';
import { renderAnnounceChannelSelect } from './wizard-announce.js';
import { fillPublication, readPublication } from './wizard-publication.js';
import { registerActions } from '../core/actions.js';
import { showElement, showToast, toggleElement } from '../core/ui.js';

export let currentWizardStep = 1;

export const WIZARD_TOTAL_STEPS = 5;

// Colour input of an event without its own accent
const DEFAULT_ACCENT_COLOR = '#8b5cf6';

// Preview area and the two switch buttons; leaving the preview drops a pending answer.
// On a wide screen the preview has its own column and stays, whatever the mode.
function showPreviewArea(visible) {
    const wide = isWideEditor();
    if (!visible && !wide) cancelWizardPreview();
    toggleElement(document.getElementById('wizard-preview'), visible || wide);
    for (const mode of ['edit', 'preview']) {
        const button = document.getElementById(`wizard-mode-${mode}`);
        const active = (mode === 'preview') === visible;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', String(active));
    }
    glideTabs(document.getElementById('wizard-mode'));
}

/**
 * Switch between editing the current step and the preview of the whole input.
 *
 * @param {string} mode -> "edit" or "preview".
 * @returns {Promise<void>} -> Resolves when the preview is drawn (at once for "edit").
 */
export function setWizardMode(mode) {
    // The column of a wide screen shows the preview beside the step; there is nothing to switch
    const preview = mode === 'preview' && !isWideEditor();
    showPreviewArea(preview);
    toggleElement(document.getElementById(`wizard-page-${currentWizardStep}`), !preview);
    if (!preview) return Promise.resolve();
    return renderWizardPreview(collectEventDraft(), document.getElementById('event-edit-id').value);
}

export function wizardGoTo(step) {
    showPreviewArea(false);
    // Hide current page & deactivate indicator
    document.getElementById(`wizard-page-${currentWizardStep}`).style.display = 'none';

    currentWizardStep = step;

    // Show new page
    const page = document.getElementById(`wizard-page-${step}`);
    showElement(page);

    // Update step indicators
    for (let i = 1; i <= WIZARD_TOTAL_STEPS; i++) {
        const el = document.getElementById(`wstep-${i}`);
        el.setAttribute('aria-current', i === step ? 'step' : 'false');
        el.classList.remove('active', 'completed');
        if (i === step) el.classList.add('active');
        else if (i < step) el.classList.add('completed');
    }

    // Navigation buttons
    toggleElement(document.getElementById('wizard-btn-back'), step > 1);
    toggleElement(document.getElementById('wizard-btn-next'), step < WIZARD_TOTAL_STEPS);
    toggleElement(document.getElementById('wizard-btn-save'), step === WIZARD_TOTAL_STEPS);
    updateNotifySwitch(step === WIZARD_TOTAL_STEPS ? collectEventDraft() : null);
    updateSeriesScope(step === WIZARD_TOTAL_STEPS);
    document.getElementById('wizard-step-counter').textContent = `Schritt ${step} von ${WIZARD_TOTAL_STEPS}`;

    // Refresh EasyMDE when returning to step 1
    if (step === 1 && state.descriptionEditor) {
        setTimeout(() => state.descriptionEditor.codemirror.refresh(), 50);
    }

    // The date pickers are created when their step is first shown
    if (step === 2) ensureDatePickers();
}

export function wizardNext() {
    const errors = checkWizardStep(currentWizardStep, collectEventDraft());
    const first = showStepErrors(currentWizardStep, errors);
    if (errors.length > 0) {
        // The marks need the step in view; from the preview it goes back to editing
        setWizardMode('edit');
        first?.focus();
        return;
    }
    if (currentWizardStep < WIZARD_TOTAL_STEPS) {
        wizardGoTo(currentWizardStep + 1);
    }
}

export function wizardBack() {
    if (currentWizardStep > 1) {
        wizardGoTo(currentWizardStep - 1);
    }
}

/**
 * Show the star at the start date while the status is "Aktiv": drafts may wait for a date.
 *
 * @returns {void}
 */
export function updateStartRequired() {
    toggleElement(document.getElementById('event-start-required'), document.getElementById('event-status').value === 'active');
}

// Mirrors normalizeReminderHours in utils/reminders.js: stored list, legacy number or the form text "24, 1"
export function reminderHoursOf(value) {
    const raw = Array.isArray(value) ? value.map(reminder => reminder?.hours) : String(value ?? '').split(/[\s,;]+/);
    return [...new Set(raw.map(hours => Number.parseFloat(hours)).filter(hours => Number.isFinite(hours) && hours > 0))];
}

// Categories in older events and imports can differ from today's preset list.
// Retain one extra option for this draft. Set text through the DOM, never markup.
function setWizardCategory(value) {
    const field = document.getElementById('event-category');
    field.querySelector('option[data-stored]')?.remove();
    if (value && field.options && ![...field.options].some(option => option.value === value)) {
        const option = document.createElement('option');
        option.dataset.stored = '1';
        option.value = value;
        option.textContent = value;
        field.appendChild(option);
    }
    field.value = value;
}

/**
 * Empty every field for a new event and show step 1.
 *
 * @returns {Promise<Object|undefined>} -> Empty initial draft, before typing while optional resources load.
 */
export async function resetWizard({ isWanted = () => true } = {}) {
    resetTemplateChoice();
    state.pendingPollDecision = state.pendingPluginOrigin = null;
    rememberLoadedEvent(null);
    await rememberSeries(null);
    if (!isWanted()) return;
    document.getElementById('event-edit-id').value = '';
    document.getElementById('event-title').value = '';
    ['event-description', 'event-ai-notes'].forEach(id => { document.getElementById(id).value = ''; });
    document.getElementById('event-banner-url').value = '';
    document.getElementById('event-site-enabled').checked = false;
    document.getElementById('event-site-banner').checked = false;
    document.getElementById('event-site-text').value = '';
    document.getElementById('event-start-date').value = '';
    document.getElementById('event-end-date').value = '';
    document.getElementById('event-max').value = '0';
    setWizardCategory('');
    document.getElementById('event-access').value = 'open';
    document.getElementById('event-approval').value = 'manual';
    document.getElementById('event-status').value = 'active';
    document.getElementById('event-reminder').value = '';
    document.getElementById('event-assign-role').value = '';
    document.getElementById('wizard-program').innerHTML = programEditor('wizard');
    // Everything collectEventDraft() reads starts empty: nothing of the last event stays behind
    document.getElementById('event-checkin-message').value = '';
    document.getElementById('event-accent-color').value = DEFAULT_ACCENT_COLOR;
    for (const id of ['event-location-text', 'event-location-channel-id', 'event-location-channel-type']) document.getElementById(id).value = '';
    document.getElementById('event-recurring').checked = false;
    document.getElementById('recurring-options').style.display = 'none';
    document.getElementById('event-recurring-interval').value = 'weekly';
    document.getElementById('event-recurring-until').value = '';
    ['event-auto-create-channels', 'event-allow-tentative'].forEach(id => { document.getElementById(id).checked = false; });
    document.getElementById('channel-config-options').style.display = 'none';
    document.getElementById('event-channel-type').value = 'voice';
    document.getElementById('event-voice-name').value = '';
    document.getElementById('event-text-name').value = '';
    // Default channel; loadWizardBotSettings fills the options (B-11)
    document.getElementById('event-announce-channel').value = '';
    fillPublication();
    document.getElementById('event-allow-guests').checked = true;
    renderSlotEditor([]);
    document.getElementById('form-fields-builder').innerHTML = '';
    document.getElementById('role-requirement-area').style.display = 'none';

    // Reset Custom Messages
    document.getElementById('event-custom-msg-toggle').checked = false;
    document.getElementById('custom-msg-options').style.display = 'none';
    document.getElementById('event-msg-registration').value = '';
    document.getElementById('event-msg-accepted').value = '';
    document.getElementById('event-msg-rejected').value = '';

    // A previous instance is reset synchronously. A new one reads the live
    // textarea, including input typed while its local script was loading.
    state.descriptionEditor?.value('');
    document.getElementById('role-checkboxes').innerHTML = '';
    document.getElementById('wizard-requirements').innerHTML = '';

    if (state.startDatePicker) state.startDatePicker.clear();
    if (state.endDatePicker) state.endDatePicker.clear();
    DEADLINE_PICKERS.forEach(({ key, selector }) => {
        if (state[key]) state[key].clear();
        else document.querySelector(selector).value = '';
    });

    // Banner preview (typing runs it through data-input)
    updateBannerPreview();

    // The form is already visible. Reset it before waiting for remote choices
    // so their arrival never clears a new error or jumps back to step one.
    clearAllMarks();
    updateStartRequired();
    wizardGoTo(1);

    document.getElementById('event-access').onchange = function () {
        document.getElementById('role-requirement-area').style.display = this.value === 'role-required' ? 'block' : 'none';
    };

    const blank = collectEventDraft();
    await Promise.all([ensureDescriptionEditor(), loadRoles(isWanted)]);
    if (!isWanted()) return;
    showRequirements();
    await startTemplateChoice();
    if (isWanted()) await loadWizardBotSettings(isWanted);
    return blank;
}

/**
 * Put event settings into the wizard: editing an event and applying a template (W-10).
 * Dates, deadlines, status and series inputs stay as they are.
 *
 * @param {Object} fields -> Stored event or template settings.
 * @param {Function} [isWanted] -> False after the original editor was closed or replaced.
 * @returns {Promise<void>}
 */
export async function fillWizard(fields, isWanted = () => true) {
    const event = fields || {};
    document.getElementById('event-title').value = event.title || '';
    await ensureDescriptionEditor();
    if (!isWanted()) return;
    state.descriptionEditor.value(event.description || '');
    document.getElementById('event-ai-notes').value = event.aiNotes || '';
    document.getElementById('event-banner-url').value = event.bannerUrl || '';
    document.getElementById('event-site-enabled').checked = event.sitePreview?.enabled === true;
    document.getElementById('event-site-banner').checked = event.sitePreview?.includeBanner === true;
    document.getElementById('event-site-text').value = event.sitePreview?.text || '';
    const accentEl = document.getElementById('event-accent-color');
    if (accentEl) accentEl.value = event.accentColor || DEFAULT_ACCENT_COLOR;

    const locationTextEl = document.getElementById('event-location-text');
    const locationChanId = document.getElementById('event-location-channel-id');
    const locationChanType = document.getElementById('event-location-channel-type');
    if (locationTextEl) locationTextEl.value = event.location?.text || '';
    if (locationChanId) locationChanId.value = event.location?.channelId || '';
    if (locationChanType) locationChanType.value = event.location?.channelType || '';

    // Banner preview (typing runs it through data-input)
    updateBannerPreview();
    document.getElementById('event-max').value = event.maxParticipants || 0;
    setWizardCategory(event.category || '');
    document.getElementById('event-access').value = event.accessMode || 'open';
    document.getElementById('event-approval').value = event.approvalMode || 'manual';
    document.getElementById('event-reminder').value = reminderHoursOf(event.reminderHours).join(', ');
    document.getElementById('event-checkin-message').value = event.checkinMessage || '';
    document.getElementById('event-auto-create-channels').checked = !!event.autoCreateChannels;

    toggleElement(document.getElementById('channel-config-options'), event.autoCreateChannels);
    const cConfig = event.channelConfig || {};
    document.getElementById('event-channel-type').value = cConfig.type || 'voice';
    document.getElementById('event-voice-name').value = cConfig.voiceName || '';
    document.getElementById('event-text-name').value = cConfig.textName || '';
    await renderAnnounceChannelSelect(event.announceChannelId || '', isWanted);
    if (!isWanted()) return;
    fillPublication(event);

    document.getElementById('event-allow-guests').checked = event.allowGuests !== false;
    document.getElementById('event-allow-tentative').checked = event.allowTentative === true;
    renderSlotEditor(event.slots || []);

    await loadRoles(isWanted);
    if (!isWanted()) return;
    showRequirements(event.requirements);
    document.getElementById('event-assign-role').value = event.assignRoleId || '';
    document.getElementById('wizard-program').innerHTML = programEditor('wizard', event.program);

    // Custom Messages
    const customMsgs = event.customBotMessages || {};
    const hasCustom = customMsgs.registration || customMsgs.accepted || customMsgs.rejected;
    document.getElementById('event-custom-msg-toggle').checked = !!hasCustom;
    document.getElementById('custom-msg-options').style.display = hasCustom ? 'block' : 'none';
    document.getElementById('event-msg-registration').value = customMsgs.registration || '';
    document.getElementById('event-msg-accepted').value = customMsgs.accepted || '';
    document.getElementById('event-msg-rejected').value = customMsgs.rejected || '';

    document.getElementById('role-requirement-area').style.display = event.accessMode === 'role-required' ? 'block' : 'none';
    const requiredRoles = new Set(event.requiredRoles || []);
    document.querySelectorAll('#role-checkboxes input').forEach(cb => { cb.checked = requiredRoles.has(cb.value); });

    const builder = document.getElementById('form-fields-builder');
    builder.innerHTML = '';
    (event.formFields || []).forEach(field => addFormField(field));
}

/**
 * Put collected input back into the wizard: everything collectEventDraft() reads,
 * including dates, status and the repeat fields that fillWizard() leaves alone.
 *
 * @param {Object} draft -> Result of collectEventDraft() (e.g. kept by editor-draft.js).
 * @param {Function} [isWanted] -> Whether the original editor is still open.
 * @returns {Promise<void>}
 */
export async function applyDraft(draft, isWanted = () => true) {
    ensureDatePickers();
    state.startDatePicker.setDate(draft.startDate || null);
    state.endDatePicker.setDate(draft.endDate || null);
    DEADLINE_PICKERS.forEach(({ key, field }) => state[key].setDate(draft[field] || null));
    document.getElementById('event-status').value = draft.status || 'active';
    document.getElementById('event-recurring').checked = !!draft.recurring;
    toggleElement(document.getElementById('recurring-options'), !!draft.recurring);
    document.getElementById('event-recurring-interval').value = draft.recurringInterval || 'weekly';
    document.getElementById('event-recurring-until').value = draft.recurringUntil || '';
    if (draft.fromPoll) state.pendingPollDecision = draft.fromPoll;
    if (draft.pluginOrigin) state.pendingPluginOrigin = draft.pluginOrigin;
    await fillWizard(draft, isWanted);
    if (isWanted()) updateStartRequired();
}

/**
 * Load an event into the wizard and show step 1.
 *
 * @param {string} eventId -> The event document ID.
 * @param {Object} [options]
 * @param {Function} [options.isWanted] -> Asked when the event arrives: false = another editor was opened meanwhile, nothing is filled.
 * @returns {Promise<Object|null>} -> The loaded event; null when it does not exist, cannot be loaded or is no longer wanted (nothing is shown then).
 */
export async function loadEventIntoWizard(eventId, { isWanted = () => true } = {}) {
    resetTemplateChoice();
    state.pendingPollDecision = state.pendingPluginOrigin = null;
    try {
        const res = await fetch(`/api/events/${encodeURIComponent(eventId)}?status=all`);
        if (!res.ok) return null;
        const event = await res.json();
        if (!isWanted()) return null;

        rememberLoadedEvent(event);
        document.getElementById('event-edit-id').value = eventId;

        ensureDatePickers();
        state.startDatePicker.setDate(event.startDate || null);
        state.endDatePicker.setDate(event.endDate || null);
        DEADLINE_PICKERS.forEach(({ key, field }) => state[key].setDate(event[field] || null));

        document.getElementById('event-status').value = event.status || 'active';

        // Recurring fields
        const recurringCb = document.getElementById('event-recurring');
        recurringCb.checked = !!event.recurring;
        toggleElement(document.getElementById('recurring-options'), event.recurring);
        document.getElementById('event-recurring-interval').value = event.recurringInterval || 'weekly';
        document.getElementById('event-recurring-until').value = event.recurringUntil || '';
        await rememberSeries(event, isWanted);
        if (!isWanted()) return null;
        await fillWizard(event, isWanted);
        if (!isWanted()) return null;
        renderTemplateChooser({ editing: true });
        await loadWizardBotSettings(isWanted);
        if (!isWanted()) return null;

        document.getElementById('event-access').onchange = function () {
            document.getElementById('role-requirement-area').style.display = this.value === 'role-required' ? 'block' : 'none';
        };

        clearAllMarks();
        updateStartRequired();

        // Reset wizard to step 1
        wizardGoTo(1);
        return event;
    } catch {
        return null;
    }
}

/**
 * Input of the wizard as POST/PUT /api/admin/events expects it; also the draft of the checks and the preview.
 *
 * @returns {Object} -> Event fields; form fields unfiltered, so empty labels can be reported.
 */
export function collectEventDraft() {
    return {
        title: document.getElementById('event-title').value,
        description: state.descriptionEditor ? state.descriptionEditor.value() : document.getElementById('event-description').value,
        aiNotes: document.getElementById('event-ai-notes').value,
        bannerUrl: document.getElementById('event-banner-url').value,
        sitePreview: {
            enabled: document.getElementById('event-site-enabled').checked,
            includeBanner: document.getElementById('event-site-banner').checked,
            text: document.getElementById('event-site-text').value
        },
        startDate: state.startDatePicker && state.startDatePicker.selectedDates[0] ? state.startDatePicker.selectedDates[0].toISOString() : '',
        endDate: state.endDatePicker && state.endDatePicker.selectedDates[0] ? state.endDatePicker.selectedDates[0].toISOString() : '',
        registrationDeadline: deadlineValue('registrationDeadlinePicker'),
        unregisterDeadline: deadlineValue('unregisterDeadlinePicker'),
        maxParticipants: document.getElementById('event-max').value,
        category: document.getElementById('event-category').value,
        accessMode: document.getElementById('event-access').value,
        approvalMode: document.getElementById('event-approval').value,
        status: document.getElementById('event-status').value,
        reminderHours: document.getElementById('event-reminder').value,
        assignRoleId: document.getElementById('event-assign-role').value,
        requiredRoles: getSelectedRoles(),
        requirements: readRequirements(),
        formFields: getFormFieldsFromBuilder(),
        recurring: document.getElementById('event-recurring').checked,
        recurringInterval: document.getElementById('event-recurring-interval').value,
        recurringUntil: document.getElementById('event-recurring-until').value,
        // Only for the check: a series date cannot get an earlier end (W-11)
        storedRecurringUntil: storedRecurringUntil(),
        checkinMessage: document.getElementById('event-checkin-message').value,
        autoCreateChannels: document.getElementById('event-auto-create-channels').checked,
        channelConfig: {
            type: document.getElementById('event-channel-type').value,
            voiceName: document.getElementById('event-voice-name').value.trim(),
            textName: document.getElementById('event-text-name').value.trim()
        },
        // Own announcement channel, '' = default (B-11)
        announceChannelId: document.getElementById('event-announce-channel')?.value || '',
        publication: readPublication(),
        allowGuests: document.getElementById('event-allow-guests').checked,
        allowTentative: document.getElementById('event-allow-tentative').checked,
        slots: getSlotsFromEditor(),
        program: readProgram('wizard'),
        fromPoll: state.pendingPollDecision || undefined,
        pluginOrigin: state.pendingPluginOrigin || undefined, // ui.openEventEditor; never null (the server refuses it)
        customBotMessages: {
            registration: document.getElementById('event-msg-registration').value,
            accepted: document.getElementById('event-msg-accepted').value,
            rejected: document.getElementById('event-msg-rejected').value
        },
        accentColor: document.getElementById('event-accent-color')?.value || '',
        location: (() => {
            const text = document.getElementById('event-location-text')?.value?.trim() || '';
            if (!text) return null;
            return {
                text,
                channelId: document.getElementById('event-location-channel-id')?.value || '',
                channelType: document.getElementById('event-location-channel-type')?.value || ''
            };
        })(),
    };
}

/**
 * Body of PUT /api/admin/events/:id.
 *
 * @param {Object} draft -> Input of collectEventDraft().
 * @returns {Object} -> Draft with the notification flag and, for a series date, `applyTo`.
 */
function editBody(draft) {
    const scope = seriesScope();
    return { ...draft, notifyParticipants: notifyRequested(), ...(scope ? { applyTo: scope } : {}) };
}

export async function saveEvent() {
    const draft = collectEventDraft();
    // Every step is checked and marked; the first one with problems is shown, nothing is sent
    let firstStep = 0;
    let firstInput = null;
    for (let step = 1; step <= WIZARD_TOTAL_STEPS; step++) {
        const errors = checkWizardStep(step, draft);
        const input = showStepErrors(step, errors);
        if (errors.length > 0 && !firstStep) {
            firstStep = step;
            firstInput = input;
        }
    }
    if (firstStep) {
        wizardGoTo(firstStep);
        firstInput?.focus();
        return;
    }

    const editId = document.getElementById('event-edit-id').value;
    try {
        const url = editId ? `/api/admin/events/${editId}` : '/api/admin/events';
        const method = editId ? 'PUT' : 'POST';
        const res = await fetch(url, {
            method,
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': state.csrfToken
            },
            // Change DMs only on request and only for edits (W-04); series dates send their scope (W-11)
            body: JSON.stringify(editId ? editBody(draft) : draft)
        });

        if (res.ok) {
            const answer = await res.json();
            state.pendingPluginOrigin = null;
            showToast(editId ? savedEventToast(answer) : 'Event erstellt!', 'success');
            if (!editId && state.pendingPollDecision) {
                const decidedPollId = state.pendingPollDecision.pollId;
                state.pendingPollDecision = null;
                showToast('Abstimmung entschieden – alle Abstimmenden bekommen eine DM.', 'success');
                closeEventEditor({ saved: true, to: `poll/${decidedPollId}` });
            } else {
                // The page the admin came from loads the saved event itself
                closeEventEditor({ saved: true });
            }
        } else {
            const err = await res.json();
            showToast(err.error || 'Fehler', 'danger');
        }
    } catch {
        showToast('Netzwerkfehler.', 'danger');
    }
}

registerActions({
    wizardGoTo: (el) => wizardGoTo(Number(el.dataset.step)),
    wizardNext: () => wizardNext(),
    wizardBack: () => wizardBack(),
    saveEvent: () => saveEvent(),
    updateStartRequired: () => updateStartRequired(),
    setWizardMode: (el) => setWizardMode(el.dataset.mode)
});
