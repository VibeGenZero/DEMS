/** All suggestions stay attached to the original form field. Change events,
 * rerendered forms and account changes invalidate the review and the undo. */
import { state } from '../core/state.js';
import { escapeHtml } from '../core/ui.js';
import { registerActions } from '../core/actions.js';
import { communityRequest } from '../pages/community-api.js';

const tasks = {
    website: { target: 'site-field', label: 'Website-Text entwerfen' },
    news: { target: 'post-markdown', label: 'Beitrag entwerfen' },
    announcement: { target: 'announce-text', label: 'Ankündigung entwerfen' },
    feedback: { target: 'report-summary', label: 'Freigegebenes Feedback zusammenfassen' },
    insights: { target: 'insights-note', label: 'Kennzahlen erklären' }
};
const reviews = new WeakMap();
const available = () => state.currentUser?.isAdmin === true && state.aiInfo?.adminAssistant;
const stale = 'Der Entwurf wurde geändert. Fordere einen neuen Vorschlag an.';

export function editorialTools(kind, key = '') {
    if (!available() || !Object.hasOwn(tasks, kind)) return '';
    const hint = {
        website: 'Die KI erhält den Text dieses Bausteins.',
        news: 'Die KI erhält den Text des Beitrags.',
        announcement: 'Die KI erhält Eventtitel, Beginn und deine Nachricht.',
        feedback: 'Die KI erhält nur Anzahl und Durchschnitt ab drei Bewertungen. Speichere dazu den Entwurf mit aktivierter Feedbackanzeige.',
        insights: 'Die KI erhält nur die Gesamtwerte für den gewählten Zeitraum.'
    }[kind];
    return `<div class="my-2 text-break" data-proposal="${kind}" data-source="${escapeHtml(key)}">
        <button type="button" class="btn btn-sm btn-secondary" data-click="requestTextProposal">
            <i class="bi bi-stars me-1" aria-hidden="true"></i>${tasks[kind].label}
        </button>
        <small class="form-text d-block">${hint}</small>
        <div role="status" data-review></div>
    </div>`;
}

function requestData(kind, key, text) {
    if (kind === 'insights') return { kind, range: key };
    if (kind === 'feedback') return { kind, eventId: key };
    if (kind === 'announcement') return { kind, eventId: key, text };
    if (kind === 'website') return { kind, blockType: key, text };
    return { kind, text };
}

function invalidate(root, message = '') {
    reviews.get(root)?.controller.abort();
    reviews.delete(root);
    root.querySelector('[data-review]').textContent = message;
    root.querySelector('[data-click="requestTextProposal"]').disabled = false;
}

function watch(root, review) {
    reviews.set(root, review);
    review.field.addEventListener('input', () => invalidate(root, stale), { once: true, signal: review.controller.signal });
}

function valid(root, review) {
    if (!review || !root.isConnected || review.controller.signal.aborted || reviews.get(root) !== review) return false;
    const field = document.getElementById(tasks[root.dataset.proposal].target);
    if (!available() || state.currentUser !== review.user || location.hash !== review.route ||
        review.field !== field || field.value !== (review.applied ? review.after : review.before)) {
        invalidate(root, stale);
        return false;
    }
    return true;
}

async function requestTextProposal(button) {
    if (!available() || button.disabled) return;
    const root = button.closest('[data-proposal]');
    const { proposal: kind, source } = root.dataset;
    const field = document.getElementById(tasks[kind].target);
    const output = root.querySelector('[data-review]');
    invalidate(root);
    const review = { field, before: field.value, controller: new AbortController(), user: state.currentUser, route: location.hash };
    watch(root, review);
    button.disabled = true;
    output.textContent = 'Vorschlag wird erstellt …';
    try {
        const input = requestData(kind, source, field.value);
        const { text } = await communityRequest('/api/admin/ai/proposal', 'POST', input, review.controller.signal);
        if (!valid(root, review)) return;
        if (!text || typeof text !== 'string' || (field.maxLength > 0 && text.length > field.maxLength)) {
            return invalidate(root, 'Der Vorschlag passt nicht in dieses Feld.');
        }
        review.after = text;
        const show = value => escapeHtml(value).replace(/\n/g, '<br>') || '–';
        output.innerHTML = `<div class="mt-2"><strong>Vorher</strong><p>${show(review.before)}</p>
            <strong>Nachher</strong><p>${show(text)}</p>
            <div class="d-flex flex-wrap gap-2">
                <button type="button" class="btn btn-sm btn-accent" data-click="acceptTextProposal">In den Entwurf übernehmen</button>
                <button type="button" class="btn btn-sm btn-secondary" data-click="discardTextProposal">Verwerfen</button>
            </div></div>`;
        output.querySelector('button').focus();
    } catch (error) {
        if (valid(root, review)) invalidate(root, error.status ? error.message : 'Die KI ist gerade nicht erreichbar.');
    } finally {
        if (reviews.get(root) === review) button.disabled = false;
    }
}

function apply(button, undo) {
    const root = button.closest('[data-proposal]');
    const review = reviews.get(root);
    if (!valid(root, review) || Boolean(review.applied) !== undo || !review.after) return;
    invalidate(root);
    const { field } = review;
    field.value = undo ? review.before : review.after;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    if (undo) return field.focus();
    watch(root, { ...review, applied: true, controller: new AbortController() });
    const output = root.querySelector('[data-review]');
    output.innerHTML = '<button type="button" class="btn btn-ghost btn-sm" data-click="undoTextProposal">Rückgängig</button>';
    output.querySelector('button').focus();
}

registerActions({
    requestTextProposal,
    acceptTextProposal: button => apply(button, false),
    undoTextProposal: button => apply(button, true),
    discardTextProposal: button => {
        const root = button.closest('[data-proposal]');
        invalidate(root);
        root.querySelector('button').focus();
    }
});
