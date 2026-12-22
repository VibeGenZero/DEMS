/** Fetch the current audience's feed for each visit. Never retain protected widget entries. */
import { state } from '../core/state.js';
import { escapeHtml } from '../core/ui.js';
import { communityRequest } from './community-api.js';

export function postViewer() {
    const user = state.currentUser;
    return JSON.stringify([user?.id, user?.isAdmin, user?.roles, user?.permissions]);
}

export async function renderCommunityWidget({ signal }) {
    const viewer = postViewer();
    const data = await communityRequest('/api/community', 'GET', null, signal);
    if (signal.aborted || viewer !== postViewer() || !data.items?.length) return '';
    const items = data.items.slice(0, 3).map(post => `<li><a href="#community/${escapeHtml(post.id)}">
        <div class="home-item"><strong>${escapeHtml(post.title)}</strong><small>${escapeHtml(post.category)}</small></div>
        <i class="bi bi-chevron-right" aria-hidden="true"></i></a></li>`);
    return `<h3><i class="bi bi-newspaper me-2" aria-hidden="true"></i>Community</h3>
        <ul class="home-list">${items.join('')}</ul><a class="btn btn-secondary btn-sm widget-action" href="#community">Alle Beiträge lesen</a>`;
}
