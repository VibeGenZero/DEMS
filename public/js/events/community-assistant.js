/** A single question with a member-selected scope. No previous answer goes back to the provider. */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { escapeHtml } from '../core/ui.js';
import { communityRequest } from '../pages/community-api.js';

const scopes = {
    events: ['Events', 'Welche Events stehen bald an?'],
    games: ['Spielrunden', 'Welche Spielrunden suchen Mitspieler?'],
    rules: ['Regeln', 'Welche Regeln gelten bei uns?'],
    faq: ['FAQ', 'Welche Fragen werden häufig gestellt?'],
    week: ['Meine Woche', 'Welche Termine habe ich in den nächsten sieben Tagen?']
};
const byId = id => document.getElementById(id);
export const homeShortcuts = `<div class="page-actions">
    <a class="btn btn-secondary" href="#events"><i class="bi bi-search me-1" aria-hidden="true"></i>Events suchen</a>
    <a class="btn btn-secondary" href="#profile"><i class="bi bi-calendar-check me-1" aria-hidden="true"></i>Meine Termine</a>
</div>`;
let pending;

export function clearCommunityAssistant() {
    pending?.abort();
    pending = null;
    byId('community-assistant')?.remove?.();
}

export function communityAssistant(enabled) {
    if (!enabled) return '';
    return `<details id="community-assistant" class="glass-card card-padded mb-3">
        <summary><i class="bi bi-stars me-2" aria-hidden="true"></i>Community-Assistenz</summary>
        <p class="mt-3">Die KI erhält deine Frage und nur die sichtbaren Inhalte des gewählten Bereichs. „Meine Woche“ sendet Titel und Zeiten deiner bestätigten Termine.</p>
        <div class="d-flex gap-2 flex-wrap mb-3" role="group" aria-label="Bereich und Beispielfrage">
        ${Object.entries(scopes).map(([id, [label]]) => `<button type="button" class="btn btn-outline-primary btn-sm"
            data-click="chooseQuestionScope" data-scope="${id}" aria-pressed="${id === 'events'}">${label}</button>`).join('')}
        </div>
        <form id="community-question" data-scope="events">
            <label class="form-label" for="community-question-text">Deine Frage</label>
            <div class="input-group">
                <input type="text" class="form-control" id="community-question-text" maxlength="500" required autocomplete="off" placeholder="Welche Events stehen bald an?">
                <button class="btn btn-primary" type="submit">Fragen</button>
            </div>
            <small id="question-scope" class="text-secondary">Bereich · Events</small>
        </form>
        <div class="my-3 text-break" id="community-answer" aria-live="polite"></div>${homeShortcuts}
    </details>`;
}

function chooseQuestionScope(button) {
    const { scope } = button.dataset;
    const form = byId('community-question');
    form.dataset.scope = scope;
    for (const other of byId('community-assistant').querySelectorAll('button[data-scope]')) {
        other.setAttribute('aria-pressed', String(other === button));
    }
    byId('question-scope').textContent = 'Bereich · ' + scopes[scope][0];
    byId('community-question-text').value = scopes[scope][1];
    byId('community-question-text').focus();
    byId('community-answer').textContent = '';
    pending?.abort();
}

function sourceLink(row) {
    if (!/^#(?:event\/[a-zA-Z0-9_-]+|events|p\/spielesuche)$/.test(row.target)) return '';
    return `<li><a href="${escapeHtml(row.target)}">${escapeHtml(row.title)}</a><p>${escapeHtml(row.text)}</p></li>`;
}

export function mountCommunityQuestion() {
    const form = byId('community-question');
    if (!form) return;
    form.onsubmit = async event => {
        event.preventDefault();
        const input = byId('community-question-text');
        const target = byId('community-answer');
        const question = input.value.trim();
        if (!question || pending) return;
        const viewer = state.currentUser;
        const controller = new AbortController();
        const current = () => controller === pending && !controller.signal.aborted && viewer === state.currentUser;
        pending = controller;
        target.textContent = 'Ich suche nach passenden Quellen …';
        const submit = form.querySelector('button');
        submit.disabled = true;
        try {
            const answer = await communityRequest('/api/user/ask', 'POST', { scope: form.dataset.scope, question }, controller.signal);
            if (!current()) return;
            target.innerHTML = `<p>${escapeHtml(answer.text)}</p><ul>${answer.sources.map(sourceLink).join('')}</ul>`;
        } catch (error) {
            if (current()) target.textContent = error.status ? error.message : 'Die Assistenz ist gerade nicht erreichbar.';
        } finally {
            if (pending === controller) {
                pending = null;
                submit.disabled = false;
                if (document.activeElement === submit || document.activeElement === document.body) input.focus();
            }
        }
    };
}

registerActions({ chooseQuestionScope });
