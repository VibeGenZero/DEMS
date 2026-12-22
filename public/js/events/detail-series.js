/** Dates of a series on an event page. */
import { state } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { escapeHtml } from '../core/ui.js';

export async function renderDetailSeries(eventId, event) {
    // Render series dates section if this event belongs to a series
    const seriesContainer = document.getElementById('detail-series-section');
    if (event.seriesId) {
        try {
            const seriesRes = await fetch(`/api/events/series/${event.seriesId}`);
            const seriesEvents = await seriesRes.json();
            if (state.detailEventId !== eventId) return;
            if (Array.isArray(seriesEvents) && seriesEvents.length > 1) {
                const maxVisible = 5;
                const visibleSeries = seriesEvents.slice(0, maxVisible);
                const hiddenSeries = seriesEvents.slice(maxVisible);
                const hiddenCount = hiddenSeries.length;

                const renderSeriesItem = (se) => {
                    const isCurrent = se.id === eventId;
                    const safeD = se.startDate ? se.startDate.replace(' ', 'T') : null;
                    const dateStr = safeD ? new Date(safeD).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
                    return `
                        <a class="series-date-item ${isCurrent ? 'active' : ''}" href="#event/${escapeHtml(se.id)}">
                            <span><i class="bi bi-calendar-event me-2"></i>${dateStr}</span>
                            <span class="series-date-participants"><i class="bi bi-people me-1"></i>${se.currentParticipants || 0}${se.maxParticipants > 0 ? '/' + se.maxParticipants : ''}</span>
                        </a>`;
                };

                seriesContainer.innerHTML = `
                    <div class="series-detail-section mt-4">
                        <h6 class="mb-3"><i class="bi bi-arrow-repeat me-2"></i>Termine der Serie</h6>
                        <div class="series-dates-list">
                            ${visibleSeries.map(renderSeriesItem).join('')}
                            ${hiddenCount > 0 ? `
                                <div id="detail-series-hidden" class="is-hidden">
                                    ${hiddenSeries.map(renderSeriesItem).join('')}
                                </div>
                                <button type="button" class="series-dates-toggle disclosure-toggle panel-toggle" id="detail-series-toggle"
                                    data-click="toggleDetailSeriesDates" aria-controls="detail-series-hidden" aria-expanded="false">
                                    <span id="detail-series-toggle-text">${hiddenCount} weitere Termine anzeigen</span>
                                </button>` : ''}
                        </div>
                    </div>`;
            } else {
                seriesContainer.innerHTML = '';
            }
        } catch {
            if (state.detailEventId !== eventId) return;
            seriesContainer.innerHTML = '';
        }
    } else {
        seriesContainer.innerHTML = '';
    }
}

export function toggleDetailSeriesDates() {
    const hidden = document.getElementById('detail-series-hidden');
    const toggle = document.getElementById('detail-series-toggle');
    const text = document.getElementById('detail-series-toggle-text');
    if (!hidden) return;
    const isOpen = !hidden.classList.contains('is-hidden');
    hidden.classList.toggle('is-hidden', isOpen);
    toggle.setAttribute('aria-expanded', String(!isOpen));
    const count = hidden.querySelectorAll('.series-date-item').length;
    text.textContent = isOpen ? `${count} weitere Termine anzeigen` : 'Weniger anzeigen';
}

registerActions({ toggleDetailSeriesDates: () => toggleDetailSeriesDates() });
