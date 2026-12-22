/** Core-owned cards only. Providers never receive a DOM node or a session. */
import { state } from './state.js';
import { escapeHtml } from './ui.js';

const disabled = new Set();

export function setSurfacesEnabled(id, enabled) {
    if (enabled) disabled.delete(id);
    else {
        disabled.add(id);
        if (state.currentUser?.pluginWidgets) {
            state.currentUser.pluginWidgets = state.currentUser.pluginWidgets.filter(row => row.pluginId !== id);
        }
        for (const element of document.querySelectorAll('[data-plugin-surface]')) {
            if (element.dataset.pluginSurface === id) element.remove();
        }
    }
}

export function syncSurfaceSettings(extensions) {
    const user = state.currentUser;
    if (!user) return;
    user.pluginWidgets = (extensions?.widgets || []).filter(row => !disabled.has(row.pluginId));
    if (extensions) {
        user.widgetOrder = extensions.widgetOrder;
        user.hiddenWidgets = extensions.hiddenWidgets;
    }
}

let streamExpiry;

function streamCard(row) {
    clearTimeout(streamExpiry);
    const remaining = Date.parse(row.expiresAt) - Date.now();
    const expired = 'Der Live-Status ist abgelaufen. Öffne Livestreams für die aktuelle Anzeige.';
    if (!(remaining > 0)) return '<p>' + expired + '</p>';
    const links = row.links.filter(item => /^[a-z0-9_]{1,25}$/.test(item.login)).map(item =>
        '<li><a target="_blank" rel="noopener noreferrer" href="https://www.twitch.tv/' + escapeHtml(item.login) + '">' +
        escapeHtml(item.label) + '</a></li>').join('');
    streamExpiry = setTimeout(() => {
        for (const card of document.querySelectorAll('[data-stream-links]')) card.textContent = expired;
    }, Math.min(120000, remaining));
    return '<div class="text-break" data-stream-links><p>' + escapeHtml(row.text) + '</p><ul>' + links + '</ul></div>';
}

export function surfaceCard(row) {
    if (!row?.text || disabled.has(row.pluginId)) return '';
    const items = (row.items || []).map(text => `<li>${escapeHtml(text)}</li>`).join('');
    const link = row.page && /^[a-z][a-z0-9-]{0,31}$/.test(row.page)
        ? `<a class="btn btn-outline-primary btn-sm mt-2" href="#p/${escapeHtml(row.pluginId)}/${escapeHtml(row.page)}">${escapeHtml(row.title)} öffnen</a>` : '';
    if (row.pluginId === 'streaming' && Array.isArray(row.links)) {
        return '<h3><i class="bi bi-broadcast me-2" aria-hidden="true"></i>' + escapeHtml(row.title) + '</h3>' + streamCard(row) + link;
    }
    return `<h3><i class="bi bi-puzzle me-2" aria-hidden="true"></i>${escapeHtml(row.title)}</h3>
        <p class="mb-0 text-break">${escapeHtml(row.text)}</p>${items ? '<ul class="text-break">' + items + '</ul>' : ''}${link}`;
}

export function renderProfileSurfaces(extensions) {
    const panel = document.getElementById('profile-plugin-panels');
    panel.innerHTML = (extensions?.items || []).map(row => {
        const card = surfaceCard(row);
        return card ? `<section class="mt-4" data-plugin-surface="${escapeHtml(row.pluginId)}">${card}</section>` : '';
    }).join('');
}
