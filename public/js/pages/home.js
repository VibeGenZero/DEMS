/**
 * Personal start page. Follow-up actions belong to the existing event and
 * poll pages, including the final check that an offer is still valid.
 */
import { uiText } from '../core/messages.js';
import { registerActions } from '../core/actions.js';
import { surfaceCard, syncSurfaceSettings } from '../core/plugin-surfaces.js';
import { emptyState, loadError, statusChip } from '../core/components.js';
import { onRouteLeave } from '../core/router.js';
import { state } from '../core/state.js';
import { applyStyleData, escapeHtml, showElement } from '../core/ui.js';
import { isRunning, renderDateTile, renderEventWhen } from '../events/cards.js';
import { startCountdown } from '../events/countdown.js';
import { formatOfferDeadline } from '../events/offer.js';
import { dashboardWidgets } from './dashboard-settings.js';
import { renderDiscoveryWidget } from '../events/library.js';
import { clearCommunityAssistant, communityAssistant, homeShortcuts, mountCommunityQuestion } from '../events/community-assistant.js';
import { postViewer, renderCommunityWidget } from './community-widget.js';
import { renderBadgeList } from './profile-view.js';

const copy = (key, values) => escapeHtml(uiText(key, values));
const TASKS = {
    offer: { label: uiText('home.offer'), tone: 'warning', icon: 'ticket-perforated' },
    confirm: { label: uiText('home.confirm'), tone: 'accent', icon: 'calendar-check' },
    poll: { label: uiText('home.vote'), tone: 'info', icon: 'ui-checks-grid' }
};
const CHEVRON = '<i class="bi bi-chevron-right" aria-hidden="true"></i>';
const DISCOVER = `<a class="btn btn-accent" href="#events">${copy('home.discover')}</a>`;
let request;
let expiryTimer;
let countdown;

function nextAppointment(event, now) {
    if (!event) return emptyState({ icon: 'calendar-plus', title: uiText('home.empty'), action: DISCOVER });
    const live = isRunning(event, now);
    return `<div class="home-next">
        <div>
            <h3>${copy(live ? 'home.live' : 'home.next')}</h3>
            <h4>${escapeHtml(event.title)}</h4>
            ${renderEventWhen(event, now)}
        </div>
        ${live ? '' : `<div class="countdown countdown-live" id="home-countdown" role="timer" aria-label="${copy('home.start')}"></div>`}
        <a class="btn btn-accent" href="#event/${escapeHtml(event.id)}">${copy('home.open')} ${CHEVRON}</a>
    </div>`;
}

function weekList(week, now) {
    if (!week.length) return `<p class="text-secondary mb-0">${copy('week.empty')}</p>`;
    return `<p class="text-secondary mb-2">${copy('week.count', { count: week.length })}</p>
        <ul class="home-list">${week.map(event => `<li>
        <a href="#event/${escapeHtml(event.id)}">
            ${renderDateTile(event, now)}
            <div class="home-item"><strong>${escapeHtml(event.title)}</strong>${renderEventWhen(event, now)}</div>
            ${CHEVRON}
        </a>
    </li>`).join('')}</ul>`;
}

function taskLink(task) {
    const kind = TASKS[task.type];
    const route = task.type === 'poll' ? 'poll' : 'event';
    const until = formatOfferDeadline(task.deadline);
    return `<li><a href="#${route}/${escapeHtml(task.id)}">
        <div class="home-item">
            ${statusChip(kind.label, kind)}
            <strong>${escapeHtml(task.title)}</strong>
            ${until ? `<small class="text-secondary">${copy('time.until', { deadline: until })}</small>` : ''}
        </div>
        ${CHEVRON}
    </a></li>`;
}

// Wake only at the earliest deadline. Leave the event countdown untouched
// and keep keyboard focus on a surviving task when another one expires.
function showTasks(tasks) {
    const now = Date.now();
    const open = tasks.filter(task => Object.hasOwn(TASKS, task.type) && (!task.deadline || Date.parse(task.deadline) > now));
    const list = document.getElementById('home-tasks');
    const focused = list.contains?.(document.activeElement) && document.activeElement.getAttribute('href');
    list.innerHTML = open.length
        ? `<ul class="home-list">${open.map(taskLink).join('')}</ul>`
        : `<p class="text-secondary mb-0">${copy('home.noTasks')}</p>`;
    if (focused) {
        const link = [...list.querySelectorAll('a')].find(item => item.getAttribute('href') === focused);
        (link || document.getElementById('home-task-title')).focus({ preventScroll: true });
    }
    const first = open.find(task => task.deadline);
    if (first) {
        const delay = Math.min(Date.parse(first.deadline) - now, 2147483647);
        expiryTimer = setTimeout(() => showTasks(open), delay);
    }
}

function stopHome() {
    clearCommunityAssistant();
    request?.abort();
    clearTimeout(expiryTimer);
    // The router clears timers on navigation. Reloads in place bypass it.
    if (countdown !== undefined) {
        clearInterval(countdown);
        state.countdownTimers = state.countdownTimers.filter(timer => timer !== countdown);
        countdown = undefined;
    }
}

async function badgePreview(signal) {
    const response = await fetch('/api/user/profile', { signal });
    if (!response.ok) return '';
    const { badges } = await response.json();
    if (!badges?.length) return '';
    const preview = [...badges.filter(item => item.unlocked), ...badges.filter(item => !item.unlocked)].slice(0, 3);
    return `<h3><i class="bi bi-award me-2" aria-hidden="true"></i>${copy('widget.badges')}</h3>
        <ul class="badge-list">${renderBadgeList(preview)}</ul>
        <a class="btn btn-secondary btn-sm widget-action" href="#profile">${copy('home.allBadges')}</a>`;
}

async function renderWidgets(data, signal, current) {
    const now = new Date();
    const renderers = {
        discovery: () => renderDiscoveryWidget(signal, data),
        next: () => nextAppointment(data.nextEvent, now),
        tasks: () => `<h3 id="home-task-title" tabindex="-1"><i class="bi bi-check2-square me-2" aria-hidden="true"></i>${copy('widget.tasks')}</h3>
            <div id="home-tasks"></div>`,
        week: () => `<h3><i class="bi bi-calendar-week me-2" aria-hidden="true"></i>${copy('widget.week')}</h3>
            ${weekList(data.week, now)}`,
        badges: () => badgePreview(signal),
        community: () => renderCommunityWidget({ signal })
    };
    syncSurfaceSettings(data.extensions);
    const widgets = dashboardWidgets().filter(widget => widget.visible);
    const sections = await Promise.all(widgets.map(async ({ id, label }) => {
        try {
            const row = data.extensions?.items.find(entry => entry.key === id);
            const html = row ? surfaceCard(row) : await renderers[id]?.();
            if (!html) return '';
            const classes = id === 'next' ? ' home-feature' : '';
            const plugin = row ? ` data-plugin-surface="${escapeHtml(row.pluginId)}"` : '';
            return `<section class="glass-card card-padded${classes}" data-widget="${escapeHtml(id)}"${plugin} aria-label="${escapeHtml(label)}">${html}</section>`;
        } catch {
            // An unavailable optional module must not hide the rest of the dashboard.
            return '';
        }
    }));
    if (!current()) return;
    const content = document.getElementById('home-content');
    const html = sections.join('');
    document.getElementById('home-actions').innerHTML = data.communityAssistant ? '' : homeShortcuts;
    content.innerHTML = communityAssistant(data.communityAssistant) + (html ? `<div class="home-panels">${html}</div>` : emptyState({
        icon: 'sliders', title: uiText('home.hidden'),
        action: `<a href="#profile" class="btn btn-accent">${copy('home.customize')}</a>`
    }));
    if (data.communityAssistant) mountCommunityQuestion();
    applyStyleData(content);
    const active = id => widgets.some(widget => widget.id === id);
    if (active('tasks')) showTasks(data.tasks);
    if (active('next') && data.nextEvent && !isRunning(data.nextEvent, now)) {
        countdown = startCountdown(document.getElementById('home-countdown'), data.nextEvent.startDate);
    }
}

export async function showHomeSection() {
    stopHome();
    const viewer = state.currentUser;
    const identity = postViewer();
    request = new AbortController();
    const { signal } = request;
    const current = () => !signal.aborted && viewer === state.currentUser && identity === postViewer();
    onRouteLeave(stopHome);
    showElement(document.getElementById('home-section'));
    document.getElementById('home-actions').innerHTML = '';
    const title = document.getElementById('home-title');
    const name = state.currentUser.displayName || state.currentUser.username;
    title.textContent = name ? uiText('home.greeting', { name }) : uiText('home.anonymous');
    title.focus();
    const content = document.getElementById('home-content');
    content.innerHTML = `<p class="text-secondary" role="status">${copy('home.loading')}</p><div class="skeleton skeleton-text"></div>`;
    let failure = 'home.error';
    try {
        const response = await fetch('/api/user/dashboard', { signal });
        if (response.status === 429) failure = 'common.limited';
        if (response.status === 403) failure = 'home.forbidden';
        if (!response.ok) throw new Error('Dashboard unavailable');
        const data = await response.json();
        if (!current()) return;
        await renderWidgets(data, signal, current);
    } catch {
        if (!current()) return;
        content.innerHTML = loadError({
            title: uiText(failure),
            action: `<button class="btn btn-accent" type="button" data-click="retryHome">${copy('common.retry')}</button>`
        });
    }
}

registerActions({ retryHome: showHomeSection });
