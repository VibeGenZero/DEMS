/**
 * Info page: news, privacy and „Meine Daten“ tiles and the developer line.
 */
import { state } from '../core/state.js';
import { escapeHtml, toggleElement } from '../core/ui.js';
import { getNews } from '../core/updates.js';
import { formatReleaseDate } from './news-view.js';

/**
 * News tile: the titles of the newest release (escaped).
 *
 * @param {Object|null} release -> Normalized release `{ version, date, news: [{ title }] }`.
 * @returns {string} -> List items.
 */
export function renderInfoNews(release) {
    const news = release && Array.isArray(release.news) ? release.news : [];
    return news.map(entry => `<li>${escapeHtml(entry.title)}</li>`).join('');
}

/**
 * Info page (design 2026-12-01): shows at once, no entrance animation.
 *
 * @returns {Promise<void>}
 */
export async function showInfoSection() {
    document.getElementById('info-section').style.display = 'block';

    // „Meine Daten“ only for logged-in members; the data itself only after „Anzeigen“
    toggleElement(document.getElementById('info-mydata-area'), !!state.currentUser);
    document.getElementById('info-user-data').style.display = 'none';

    const { releases } = await getNews();
    const newest = releases[0] || null;
    document.getElementById('info-news-meta').textContent = newest
        ? `v${newest.version} · ${formatReleaseDate(newest.date)}`
        : 'Noch keine Neuigkeiten.';
    document.getElementById('info-news-list').innerHTML = renderInfoNews(newest);
}

export async function showUserData() {
    const container = document.getElementById('info-user-data');
    container.style.display = 'flex';
    container.innerHTML = '<div class="text-center py-3"><div class="spinner-border spinner-border-sm text-secondary"></div><span class="text-muted ms-2">Daten werden geladen...</span></div>';

    try {
        const [profileRes, regsRes] = await Promise.all([
            fetch('/auth/me'),
            fetch('/api/user/registrations')
        ]);

        const profile = await profileRes.json();
        const registrations = await regsRes.json();

        if (!profile) {
            container.innerHTML = '<div class="alert alert-warning">Nicht eingeloggt.</div>';
            return;
        }

        container.innerHTML = `
            <div class="glass-card p-4 text-start" id="info-data-card">
                <h4 class="mb-3"><i class="bi bi-database me-2 text-accent"></i>Deine gespeicherten Daten</h4>

                <div class="info-data-group">
                    <h6><i class="bi bi-person-fill me-1"></i>Profildaten</h6>
                    <table class="table table-sm">
                        <tbody>
                            <tr><td class="text-muted info-data-key">Discord ID</td><td><code>${escapeHtml(profile.id)}</code></td></tr>
                            <tr><td class="text-muted">Username</td><td>${escapeHtml(profile.username)}</td></tr>
                            <tr><td class="text-muted">Anzeigename</td><td>${escapeHtml(profile.displayName)}</td></tr>
                            <tr><td class="text-muted">Avatar-URL</td><td class="info-data-long"><small>${escapeHtml(profile.avatar)}</small></td></tr>
                            <tr><td class="text-muted">Rollen</td><td><code>${profile.roles ? profile.roles.length + ' Rollen' : '0'}</code></td></tr>
                            <tr><td class="text-muted">Admin</td><td>${profile.isAdmin ? '<span class="text-success">Ja</span>' : '<span class="text-muted">Nein</span>'}</td></tr>
                        </tbody>
                    </table>
                </div>

                <div class="info-data-group mt-3">
                    <h6><i class="bi bi-card-checklist me-1"></i>Event-Registrierungen (${Array.isArray(registrations) ? registrations.length : 0})</h6>
                    ${Array.isArray(registrations) && registrations.length > 0 ? `
                        <div class="table-responsive">
                            <table class="table table-sm">
                                <thead>
                                    <tr>
                                        <th>Event</th>
                                        <th>Status</th>
                                        <th>Datum</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${registrations.map(reg => `
                                        <tr>
                                            <td>${escapeHtml(reg.event ? reg.event.title : 'Unbekannt')}</td>
                                            <td><span class="badge-pill status-${reg.status}">${escapeHtml(reg.status)}</span></td>
                                            <td><small>${new Date(reg.createdAt).toLocaleDateString('de-DE')}</small></td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
                    ` : '<p class="text-muted"><small>Keine Registrierungen vorhanden.</small></p>'}
                </div>

                <div class="info-data-note mt-3">
                    <i class="bi bi-info-circle me-1"></i>
                    <small class="text-muted">Diese Daten werden auf dem Server gespeichert, um die Event-Verwaltung zu ermöglichen. Session-Daten werden nach 24 Stunden automatisch gelöscht.</small>
                </div>
            </div>
        `;

    } catch {
        container.innerHTML = '<div class="alert alert-danger">Fehler beim Laden der Daten.</div>';
    }
}
