/** Member preferences. Change the displayed order only after a successful save. */
import { uiText } from '../core/messages.js';
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { escapeHtml, showToast } from '../core/ui.js';

const LABELS = Object.fromEntries(['next', 'tasks', 'week', 'badges', 'community', 'discovery']
    .map(id => [id, uiText('widget.' + id)]));
let busy = false;
let bound = false;

export function dashboardWidgets() {
    const user = state.currentUser;
    const labels = { ...LABELS, ...Object.fromEntries((user.pluginWidgets || []).map(row => [row.key, row.title])) };
    const known = Object.keys(labels);
    const order = Array.isArray(user.widgetOrder) ? user.widgetOrder.filter(id => known.includes(id)) : [];
    return [...new Set([...order, ...known])].map(id => ({
        id, label: labels[id], visible: !user.hiddenWidgets?.includes(id)
    }));
}

function widgetRow(widget, index, list) {
    const id = escapeHtml(widget.id);
    const label = escapeHtml(widget.label);
    return `<li draggable="true" data-widget="${id}">
        <i class="bi bi-grip-vertical text-secondary" aria-hidden="true"></i>
        <label class="dashboard-toggle">
            <input id="widget-${id}" type="checkbox" class="form-check-input" data-change="toggleDashboardWidget"
                data-widget="${id}" ${widget.visible ? 'checked' : ''}>
            ${label}
        </label>
        <button id="widget-up-${id}" type="button" class="btn btn-ghost btn-icon" data-click="moveDashboardWidget"
            data-widget="${id}" data-step="-1" aria-label="${label} nach oben" ${index ? '' : 'disabled'}>
            <i class="bi bi-arrow-up" aria-hidden="true"></i>
        </button>
        <button id="widget-down-${id}" type="button" class="btn btn-ghost btn-icon" data-click="moveDashboardWidget"
            data-widget="${id}" data-step="1" aria-label="${label} nach unten" ${index + 1 === list.length ? 'disabled' : ''}>
            <i class="bi bi-arrow-down" aria-hidden="true"></i>
        </button>
    </li>`;
}

function bindSorting(list) {
    if (bound) return;
    bound = true;
    let dragging;
    list.addEventListener('dragstart', event => {
        dragging = event.target.closest('li')?.dataset.widget;
        if (dragging) event.dataTransfer.setData('text/plain', dragging);
    });
    list.addEventListener('dragover', event => { if (dragging) event.preventDefault(); });
    list.addEventListener('dragend', () => { dragging = null; });
    list.addEventListener('drop', event => {
        const target = event.target.closest('li')?.dataset.widget;
        if (!dragging || !target) return;
        event.preventDefault();
        move(dragging, dashboardWidgets().findIndex(widget => widget.id === target));
        dragging = null;
    });
}

export function showDashboardSettings(status = uiText('dashboard.autosave')) {
    document.getElementById('dashboard-start').value = state.currentUser.startPage === 'home' ? 'home' : 'events';
    document.getElementById('dashboard-save-status').textContent = status;
    const list = document.getElementById('dashboard-widgets');
    list.innerHTML = dashboardWidgets().map(widgetRow).join('');
    bindSorting(list);
}

async function save(patch, focusId, fallbackId) {
    if (busy) return;
    busy = true;
    const user = state.currentUser;
    const controls = document.getElementById('dashboard-settings');
    controls.disabled = true;
    document.getElementById('dashboard-save-status').textContent = uiText('dashboard.saving');
    let status = uiText('dashboard.unchanged');
    try {
        const response = await fetch('/api/user/dashboard/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
            body: JSON.stringify(patch)
        });
        if (!response.ok) throw new Error('Dashboard settings rejected');
        const { startPage, widgetOrder, hiddenWidgets } = await response.json();
        Object.assign(user, { startPage, widgetOrder, hiddenWidgets });
        status = uiText('dashboard.saved');
    } catch {
        if (state.currentUser === user) showToast(uiText('dashboard.saveFailed'), 'danger');
    } finally {
        controls.disabled = false;
        busy = false;
        if (state.currentUser === user) {
            showDashboardSettings(status);
            const focus = document.getElementById(focusId);
            (focus?.disabled ? document.getElementById(fallbackId) : focus)?.focus();
        }
    }
}

function move(id, index, focusId) {
    const order = dashboardWidgets().map(widget => widget.id);
    const from = order.indexOf(id);
    if (from < 0 || from === index || index < 0 || index >= order.length) return;
    order.splice(from, 1);
    order.splice(index, 0, id);
    return save({ widgetOrder: order }, focusId || 'widget-' + id, 'widget-' + id);
}

function moveDashboardWidget(button) {
    const { widget, step } = button.dataset;
    const index = dashboardWidgets().findIndex(item => item.id === widget);
    return move(widget, index + Number(step), button.id);
}

function toggleDashboardWidget(input) {
    const hiddenWidgets = dashboardWidgets().filter(widget =>
        widget.id === input.dataset.widget ? !input.checked : !widget.visible
    ).map(widget => widget.id);
    return save({ hiddenWidgets }, input.id);
}

registerActions({
    setDashboardStart: select => save({ startPage: select.value }, select.id),
    moveDashboardWidget,
    toggleDashboardWidget,
    resetDashboard: button => save({ reset: true }, button.id)
});
