/**
 * Read-only evaluations: page #insights. Loads
 * GET /api/management/insights?range=…; markup and table order in
 * admin/insights-view.js.
 */
import { registerActions } from '../core/actions.js';
import { toggleElement } from '../core/ui.js';
import { state } from '../core/state.js';
import { renderInsightComparison } from './insights-comparison.js';
import { editorialTools } from './editorial.js';
import {
    DEFAULT_INSIGHT_SORT, INSIGHT_RANGES, INSIGHT_SORT_KEYS, nextInsightSort, renderInsightCategories,
    renderInsightMembers, renderInsightRanges, renderInsightTable, renderInsightTotals, renderInsightsEmpty,
    renderInsightsError, renderInsightsSkeleton, sortInsightEvents
} from './insights-view.js';

/**
 * What the admin looks at. It lives as long as the page: coming back keeps
 * range and sorting.
 */
export const insightsView = {
    range: '90',
    // Answer of the API for `range`; null until it arrived
    data: null,
    sort: { ...DEFAULT_INSIGHT_SORT }
};

const byId = (id) => document.getElementById(id);
let sequence = 0;

/**
 * Draw the page from insightsView. Does nothing before the first answer.
 *
 * @returns {void}
 */
export function renderInsights() {
    byId('insights-ranges').innerHTML = renderInsightRanges(insightsView.range);
    const data = insightsView.data;
    byId('insights-comparison').innerHTML = data ? renderInsightComparison(data) : '';
    toggleElement(byId('insights-members-panel'), !!data?.members);
    if (!data) {
        byId('insights-totals').innerHTML = '';
        byId('insights-members').innerHTML = '';
        byId('insights-categories').innerHTML = '';
        toggleElement(byId('insights-lists'), false);
        return;
    }
    byId('insights-totals').innerHTML = renderInsightTotals(data.totals || {});
    const events = Array.isArray(data.events) ? data.events : [];
    const empty = events.length === 0;
    toggleElement(byId('insights-lists'), !empty);
    byId('insights-members').innerHTML = renderInsightMembers(data.members);
    byId('insights-categories').innerHTML = renderInsightCategories(data.categories);
    byId('insights-table').innerHTML = empty
        ? renderInsightsEmpty()
        : renderInsightTable(sortInsightEvents(events, insightsView.sort), { sort: insightsView.sort });
}

/**
 * Load the evaluations of the chosen range; an answer for an older range is dropped.
 *
 * @returns {Promise<void>}
 */
export async function loadInsights() {
    const token = ++sequence;
    const user = state.currentUser;
    const range = insightsView.range;
    byId('insights-assistant').innerHTML = '';
    insightsView.data = null;
    renderInsights();
    byId('insights-table').innerHTML = renderInsightsSkeleton();
    try {
        const res = await fetch(`/api/management/insights?range=${encodeURIComponent(range)}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (token !== sequence || user !== state.currentUser || insightsView.range !== range) return;
        insightsView.data = data;
        const tools = editorialTools('insights', range);
        if (tools) byId('insights-assistant').innerHTML = `<section class="glass-card card-padded my-3">
            <label for="insights-note">Notiz zur Auswertung · bleibt nur in dieser Ansicht</label>
            <textarea id="insights-note" class="form-control" maxlength="3000" rows="3"></textarea>${tools}</section>`;
        renderInsights();
    } catch {
        if (token === sequence && user === state.currentUser) byId('insights-table').innerHTML = renderInsightsError();
    }
}

/**
 * Open the evaluations page.
 *
 * @returns {Promise<void>}
 */
export async function showInsightsSection() {
    byId('insights-section').style.display = 'block';
    await loadInsights();
}

/**
 * Switch the time range.
 *
 * @param {string} range -> Key of INSIGHT_RANGES; anything else is ignored.
 * @returns {Promise<void>}
 */
export async function setInsightRange(range) {
    if (!INSIGHT_RANGES.some(entry => entry.key === range)) return;
    insightsView.range = range;
    await loadInsights();
    if (insightsView.range === range) byId('insights-ranges').querySelector?.('[aria-selected=true]')?.focus?.();
}

/**
 * Sort the event table; the same column again turns the direction.
 *
 * @param {string} key -> One of INSIGHT_SORT_KEYS.
 * @returns {void}
 */
export function sortInsights(key) {
    if (!INSIGHT_SORT_KEYS.includes(key)) return;
    insightsView.sort = nextInsightSort(insightsView.sort, key);
    renderInsights();
    byId('insights-table').querySelector?.(`[data-sort="${key}"]`)?.focus?.();
}

registerActions({
    setInsightRange: (el) => setInsightRange(el.dataset.range),
    sortInsights: (el) => sortInsights(el.dataset.sort),
    reloadInsights: () => loadInsights()
});
