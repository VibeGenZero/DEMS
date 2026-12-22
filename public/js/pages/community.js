/** Member news, independent of the public release history. */
import { registerActions } from '../core/actions.js';
import { backLink, emptyState, statusChip } from '../core/components.js';
import { onRouteLeave } from '../core/router.js';
import { state } from '../core/state.js';
import { escapeHtml, renderMarkdownSafe, showToast } from '../core/ui.js';
import { communityRequest } from './community-api.js';
import { postViewer } from './community-widget.js';
import { resetPostEditor, showPostEditor } from './community-editor.js';
import { communityImage } from './member-card.js';
import { clearCommunityAssistant } from '../events/community-assistant.js';
import { unmountEventAssistant } from '../events/assistant.js';

const endpoint = '/api/community';
const el = id => document.getElementById(id);
const feed = () => el('community-feed');
const reactionLabels = { like: 'Gefällt mir', thanks: 'Danke', celebrate: 'Großartig' };
const back = backLink('community', 'Alle Beiträge');
const canEdit = () => state.currentUser?.isAdmin || state.currentUser?.permissions?.includes('news.edit');
const editLink = () => canEdit() ? '<a href="#community/editor" class="btn btn-secondary"><i class="bi bi-pencil" aria-hidden="true"></i> Redaktion</a>' : '';
let generation = 0;
let active;

export function clearCommunity() {
    generation++;
    active = null;
    resetPostEditor();
    feed().innerHTML = '';
}

export function forgetCommunitySession() {
    clearCommunity();
    clearCommunityAssistant();
    unmountEventAssistant();
    const widget = document.querySelector('#home-content [data-widget="community"]');
    widget?.remove?.();
}

function meta(post) {
    const when = new Date(post.publishedAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
    return `<div class="community-tags">
        ${post.pinned ? statusChip('Angeheftet', { icon: 'pin-angle', tone: 'accent' }) : ''}
        ${statusChip(post.category)}
        <time class="text-secondary small" datetime="${escapeHtml(post.publishedAt)}">${escapeHtml(when)}</time>
    </div>`;
}

export function renderPostCard(post) {
    return `<article class="glass-card community-card">
        ${communityImage(post.image)}${meta(post)}
        <h3 class="profile-heading"><a href="#community/${escapeHtml(post.id)}">${escapeHtml(post.title)}</a></h3>
        ${post.summary ? `<p class="mb-0">${escapeHtml(post.summary)}</p>` : ''}
        ${post.requiresConfirmation ? '<small class="text-secondary">Lesebestätigung erwünscht</small>' : ''}
    </article>`;
}

function renderFeed(data, category) {
    const items = data.items.map(renderPostCard);
    feed().innerHTML = `<div class="community-actions">
        <label>Kategorie<select id="post-filter" class="form-select" data-change="filterCommunityPosts">
            <option value="">Alle Kategorien</option>
            ${data.categories.map(item => `<option${category === item ? ' selected' : ''}>${escapeHtml(item)}</option>`).join('')}
        </select></label>${editLink()}</div>
        <div class="community-form mt-3">${items.join('') || emptyState({ icon: 'newspaper', title: 'Noch keine Beiträge' })}</div>`;
    el('post-filter').focus();
}

function renderCommentLine(comment) {
    return `<li class="community-card"><strong>${escapeHtml(comment.displayName)}</strong>
        <p class="community-intro">${escapeHtml(comment.text)}</p>
        ${comment.canRemove ? `<button type="button" class="btn btn-sm btn-secondary" data-click="removePostComment"
            data-id="${escapeHtml(comment.id)}">Kommentar entfernen</button>` : ''}</li>`;
}

function renderDetail(post, focus) {
    active = post;
    const buttons = Object.entries(reactionLabels).map(([type, label]) => {
        const reaction = post.reactions[type] || {};
        return `<button class="btn ${reaction.mine ? 'btn-primary' : 'btn-secondary'}" id="post-${type}" type="button"
            aria-pressed="${!!reaction.mine}" data-click="reactToPost" data-type="${type}">${label} · ${Number(reaction.count) || 0}</button>`;
    });
    feed().innerHTML = `<div class="community-actions">${back}${editLink()}</div>
        <article class="glass-card community-card mt-3">
            ${meta(post)}<h3 id="post-heading" tabindex="-1">${escapeHtml(post.title)}</h3>
            ${communityImage(post.image)}
            <div class="post-markdown">${renderMarkdownSafe(post.markdown, { article: true })}</div>
            ${post.requiresConfirmation ? `<div class="community-actions"><span>Lesebestätigung für Version ${post.version}</span>
                <button type="button" id="post-confirm" class="btn btn-primary" data-click="confirmCommunityPost"${post.confirmed ? ' disabled' : ''}>
                ${post.confirmed ? 'Gelesen und bestätigt' : 'Bestätigen'}</button></div>` : ''}
            <div class="community-actions">${buttons.join('')}</div>
        </article><section class="glass-card community-card mt-3">
            <h3 class="profile-heading">Kommentare</h3>
            <label>Dein Kommentar<textarea id="post-comment" class="form-control" rows="2" maxlength="1000"></textarea></label>
            <div><button id="post-send" type="button" class="btn btn-primary" data-click="writePostComment">Kommentieren</button></div>
            <ul id="post-comments" class="list-unstyled mb-0">${post.comments.map(renderCommentLine).join('')}</ul>
        </section>`;
    (el(focus) || el('post-heading')).focus();
}

function failed(error) {
    const missing = [401, 403, 404].includes(error.status);
    feed().innerHTML = emptyState({ title: missing ? 'Beitrag nicht verfügbar' : 'Die Beiträge konnten nicht geladen werden.',
        text: missing ? 'Dein Zugang oder der Beitrag hat sich geändert.' : '', icon: 'newspaper', action: back });
}

export async function showCommunity(param, category = '') {
    clearCommunity();
    if (!state.currentUser) return;
    el('community-section').style.display = 'block';
    const current = generation;
    const viewer = postViewer();
    onRouteLeave(clearCommunity);
    feed().innerHTML = '<p role="status">Beiträge werden geladen …</p>';
    try {
        if (param === 'editor') return await showPostEditor();
        const path = param ? '/' + encodeURIComponent(param) : category ? '?category=' + encodeURIComponent(category) : '';
        const data = await communityRequest(endpoint + path);
        if (current !== generation || viewer !== postViewer()) return;
        if (param) renderDetail(data, 'post-heading');
        else renderFeed(data, category);
    } catch (error) {
        if (current === generation) failed(error);
    }
}

async function action(button, suffix, method, data, focus) {
    if (!active || button.disabled) return;
    const current = ++generation;
    const viewer = postViewer();
    const uri = endpoint + '/' + active.id;
    button.disabled = true;
    const pending = el('post-comment').value;
    try {
        await communityRequest(uri + suffix, method, { version: active.version, ...data });
        const post = await communityRequest(uri);
        if (generation !== current || viewer !== postViewer()) return;
        renderDetail(post, focus);
        if (method !== 'POST' || suffix !== '/comments') el('post-comment').value = pending;
    } catch (error) {
        if (generation !== current) return;
        if ([401, 403, 404].includes(error.status)) return failed(error);
        button.disabled = false;
        showToast(error.status ? error.message : 'Änderung fehlgeschlagen.', 'danger');
    }
}

registerActions({
    filterCommunityPosts: element => showCommunity(null, element.value),
    confirmCommunityPost: button => action(button, '/confirm', 'POST', {}, 'post-heading'),
    reactToPost: button => action(button, '/reactions/' + button.dataset.type, 'PUT',
        { active: button.getAttribute('aria-pressed') !== 'true' }, button.id),
    writePostComment: button => action(button, '/comments', 'POST', { text: el('post-comment').value }, 'post-comment'),
    removePostComment: button => action(button, '/comments/' + button.dataset.id, 'DELETE', {}, 'post-comment')
});
