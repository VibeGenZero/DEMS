/**
 * Event overview (#events): loads the upcoming events once, filters them by
 * category and search in the browser and renders the cards of cards.js.
 * The calendar view lives in calendar.js.
 */
import { registerActions } from '../core/actions.js';
import { emptyState } from '../core/components.js';
import { animateFromTo, growMeters } from '../core/motion.js';
import { state } from '../core/state.js';
import { watchLive } from '../core/live-refresh.js';
import { escapeHtml, showElement, toggleElement } from '../core/ui.js';
import { forgetCalendarEvents, showCalendar } from './calendar.js';
import { renderCardFacts, renderEventCard, renderEventCardSkeletons } from './cards.js';
import { fetchEventPages } from './event-pages.js';
import { EVENT_VIEWS, matchingEvents, readEventPreferences, rememberEventView, selectEventFilter, changeEventFilter } from './filters.js';
import { filterOverview } from './overview-motion.js';
import { clearMiniPage } from '../pages/minipage.js';

export const UPCOMING_EVENTS_URL = '/api/events?upcoming=1&limit=100';

const SKELETON_CARDS = 6;
const RETRY_BUTTON = '<button type="button" class="btn btn-secondary btn-sm" data-click="showEventsSection">Erneut versuchen</button>';
const RESET_BUTTON = '<button type="button" class="btn btn-secondary btn-sm" data-click="resetEventFilters">Filter zurücksetzen</button>';

export let upcomingEvents = [];

export let activeCategory = '';

export let currentView = 'grid';

let owner;
let timeZone;
let limited = false;
let loadSequence = 0;
const field = id => document.getElementById('events-' + id);

export function filterEvents(events, filter, now) {
    return matchingEvents(events, filter, now, timeZone);
}

function readFilters() {
    return { search: field('search').value.trim(), category: activeCategory, from: field('from').value,
        to: field('to').value, free: Boolean(field('free').checked), mine: Boolean(field('mine').checked) };
}

function fillFilters(filter) {
    activeCategory = filter.category;
    for (const id of ['from', 'to', 'search']) field(id).value = filter[id];
    for (const id of ['free', 'mine']) field(id).checked = filter[id];
}

/**
 * Number of events per category.
 *
 * @param {Array<Object>} events -> Upcoming events.
 * @returns {Array<{ name: string, count: number }>} -> Categories that have events, sorted by name; events without a category are left out.
 */
export function categoryCounts(events) {
    const counts = new Map();
    for (const event of events) {
        const dates = event.seriesDates?.length ? event.seriesDates : [event];
        for (const category of new Set(dates.map(date => date.category ?? event.category))) {
            if (category) counts.set(category, (counts.get(category) || 0) + 1);
        }
    }
    return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

function renderCategoryBar() {
    const bar = document.getElementById('category-filter-bar');
    const counts = categoryCounts(upcomingEvents);
    // A category without upcoming events any more would leave an empty list without a chip to leave it
    if (activeCategory && !counts.some(entry => entry.name === activeCategory)) activeCategory = '';
    if (counts.length === 0) {
        bar.innerHTML = '';
        return;
    }
    const chip = (value, label, count) => `<button type="button" class="chip${activeCategory === value ? ' active' : ''}" data-click="filterByCategory" data-category="${escapeHtml(value)}" aria-pressed="${activeCategory === value}">${escapeHtml(label)} <span class="chip-count">${count}</span></button>`;
    bar.innerHTML = [chip('', 'Alle', upcomingEvents.length), ...counts.map(entry => chip(entry.name, entry.name, entry.count))].join('');
}

/**
 * Set each card's own banner colour (data-banner-bg) as a CSS variable;
 * an inline style attribute would need the CSP's 'unsafe-inline'.
 *
 * @param {Element} grid -> Container with cards (#events-grid, the wizard preview).
 * @returns {void}
 */
export function applyBannerColors(grid) {
    grid.querySelectorAll('[data-banner-bg]').forEach(media => media.style.setProperty('--event-banner-bg', media.dataset.bannerBg));
}

/**
 * Render category bar and cards (or the calendar) from the loaded events.
 *
 * @param {Date} [now] -> Reference time for "Heute" and "Läuft gerade".
 * @returns {Promise<void>|void} -> In calendar view: resolves once the calendar is rendered.
 */
export function renderOverview(now = new Date()) {
    const grid = document.getElementById('events-grid');
    const empty = document.getElementById('events-empty');
    renderCategoryBar();
    const filter = readFilters();
    const count = Object.values(filter).filter(Boolean).length;
    const badge = document.getElementById('event-filter-count');
    badge.textContent = String(count);
    toggleElement(badge, count > 0);
    toggleElement(document.getElementById('event-filter-limit'), limited);
    rememberEventView(currentView, filter);
    if (currentView === 'calendar') {
        // The empty state belongs to the cards; the calendar shows an empty month instead
        empty.style.display = 'none';
        return showCalendar(events => filterEvents(events, filter, now), filter.from || filter.to);
    }
    const visible = filterEvents(upcomingEvents, filter, now);
    if (visible.length === 0) {
        grid.innerHTML = '';
        empty.innerHTML = upcomingEvents.length === 0
            ? emptyState({ icon: 'calendar-x', title: 'Keine anstehenden Events', text: 'Sobald ein Event geplant ist, erscheint es hier.' })
            : emptyState({ icon: 'search', title: 'Keine Treffer', text: 'Kein anstehendes Event passt zu diesen Filtern.', action: RESET_BUTTON });
        empty.style.display = 'block';
        return;
    }
    empty.style.display = 'none';
    grid.innerHTML = visible.map(event => renderEventCard(event, now)).join('');
    applyBannerColors(grid);
    // The card whose copy is flying keeps its place free (events/card-flight.js)
    if (state.flyingEventId) {
        grid.querySelectorAll('.event-card').forEach(card => card.classList.toggle('is-flying', card.dataset.eventId === state.flyingEventId));
    }
}

// Cards appear one after the other and their place meters grow; not when they come back from a card flight
function revealCards() {
    if (currentView !== 'grid' || state.flyingEventId) return;
    animateFromTo('#events-grid .event-card', { y: 12, opacity: 0 }, { y: 0, opacity: 1, duration: 0.25, stagger: 0.04, ease: 'power2.out' });
    growMeters(document.querySelectorAll('#events-grid .capacity-meter'), { delay: 0.1 });
}

function showLoadError(status) {
    const empty = document.getElementById('events-empty');
    document.getElementById('events-grid').innerHTML = '';
    document.getElementById('category-filter-bar').innerHTML = '';
    empty.innerHTML = status === 429
        ? emptyState({ icon: 'clock-history', title: 'Zu viele Anfragen', text: 'Bitte warte einen Moment und versuche es dann erneut.', action: RETRY_BUTTON })
        : emptyState({ icon: 'exclamation-triangle', title: 'Events konnten nicht geladen werden', text: 'Bitte versuche es gleich noch einmal.', action: RETRY_BUTTON });
    empty.style.display = 'block';
}

/**
 * Open the overview: load the upcoming events once and render them.
 *
 * @returns {Promise<void>}
 */
export async function showEventsSection() {
    document.getElementById('events-section').style.display = 'block';
    const sequence = ++loadSequence;
    const hash = window.location.hash;
    const userId = state.currentUser?.id || null;
    if (owner !== userId) {
        owner = userId;
        upcomingEvents = [];
        const prefs = readEventPreferences(owner);
        fillFilters(prefs.filter);
        setView(prefs.view);
    }
    forgetCalendarEvents();
    toggleElement(field('manage'), false);
    document.getElementById('events-empty').style.display = 'none';
    // Coming back: the known cards at once, so a flying card can land; fresh data follows
    const cached = upcomingEvents.length > 0;
    if (cached) {
        await renderOverview();
        revealCards();
    } else {
        document.getElementById('events-grid').innerHTML = renderEventCardSkeletons(SKELETON_CARDS);
    }

    let fresh;
    try {
        const result = await fetchEventPages(UPCOMING_EVENTS_URL);
        if (sequence !== loadSequence) return;
        fresh = result.data;
        timeZone = result.timeZone;
        toggleElement(field('manage'), result.canManage);
        limited = result.limited;
        toggleElement(document.getElementById('event-filter-limit'), limited);
    } catch (error) {
        if (sequence !== loadSequence) return;
        if (error.status === 401) clearMiniPage();
        showLoadError(error.status || 0);
        return;
    }

    const changed = JSON.stringify(fresh) !== JSON.stringify(upcomingEvents);
    upcomingEvents = fresh;
    if (!cached || changed) await renderOverview();
    if (!cached) revealCards();
    if (hash !== window.location.hash || sequence !== loadSequence || !userId) return;
    field('live-notice').textContent = '';
    watchLive('/api/events/live', {
        revision: () => loadSequence,
        ready: () => currentView !== 'calendar' && state.currentUser?.id === userId,
        status: message => { field('live-notice').textContent = message; },
        apply: refreshCardFacts
    });
}

function refreshCardFacts({ events }) {
    const rows = new Map(events.map(row => [row.id, row]));
    const changed = new Set();
    const update = event => {
        const row = rows.get(event.id);
        if (!row) return false;
        const previous = JSON.stringify([event.places, event.slotSummary, event.myStatus, event.registrationClosed]);
        Object.assign(event, row);
        return previous !== JSON.stringify([row.places, row.slotSummary, row.myStatus, row.registrationClosed]);
    };
    for (const event of upcomingEvents) {
        let dirty = update(event);
        for (const date of event.seriesDates || []) if (update(date)) dirty = true;
        // A filter can display any date as the representative, with a different series count.
        if (dirty) changed.add(event.seriesId || event.id);
    }
    const now = new Date();
    const filter = readFilters();
    const visible = filterEvents(upcomingEvents, filter, now);
    const cards = [...document.querySelectorAll('#events-grid .event-card[data-event-id]')];
    if (visible.length !== cards.length || visible.some((row, i) => row.id !== cards[i].dataset.eventId)) {
        const focusId = document.activeElement?.dataset.eventId;
        renderOverview(now);
        if (focusId) {
            const links = [...document.querySelectorAll('#events-grid .event-card[data-event-id]')];
            (links.find(el => el.dataset.eventId === focusId) || field('search')).focus({ preventScroll: true });
        }
        return;
    }
    visible.forEach((event, index) => {
        if (changed.has(event.seriesId || event.id)) {
            cards[index].querySelector('.event-card-facts').innerHTML = renderCardFacts(event, now);
        }
    });
}

/**
 * Show only one category ('' = all).
 *
 * @param {string} category -> Category text.
 * @returns {Promise<void>|void} -> See renderOverview().
 */
export function filterByCategory(category) {
    activeCategory = category;
    return applyFilter();
}

// A new filter in the card view lets the cards glide; the calendar just redraws
function applyFilter() {
    const grid = document.getElementById('events-grid');
    if (currentView === 'calendar' || !grid) return renderOverview();
    const nextIds = filterEvents(upcomingEvents, readFilters()).map(event => String(event.id ?? ''));
    filterOverview(grid, nextIds, () => renderOverview());
}

export function resetEventFilters() {
    fillFilters(selectEventFilter(''));
    field('search').focus({ preventScroll: true });
    return applyFilter();
}

function setView(view) {
    currentView = EVENT_VIEWS.includes(view) ? view : 'grid';
    for (const name of EVENT_VIEWS) {
        const button = document.getElementById('view-' + name + '-btn');
        button.classList.toggle('active', name === currentView);
        button.setAttribute('aria-pressed', String(name === currentView));
    }
    field('grid').classList.toggle('is-list', currentView === 'list');
    toggleElement(field('grid'), currentView !== 'calendar');
    toggleElement(field('calendar'), currentView === 'calendar');
}

export async function switchView(view) {
    setView(view);
    await renderOverview();
}

registerActions({
    showEventsSection: () => showEventsSection(),
    filterByCategory: (el) => filterByCategory(el.dataset.category),
    searchEvents: () => applyFilter(),
    chooseEventFilter: el => { fillFilters(selectEventFilter(el.value)); return applyFilter(); },
    saveEventFilter: () => changeEventFilter('save', readFilters()),
    renameEventFilter: () => changeEventFilter('rename', readFilters()),
    deleteEventFilter: () => changeEventFilter('delete', readFilters()),
    resetEventFilters: () => resetEventFilters(),
    switchView: (el) => switchView(el.dataset.view)
});
