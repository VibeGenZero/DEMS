/** Management landing page. Every action is checked separately by its own server route. */
import { showManagementRules } from './management-rules.js';
import { showManagementAudit } from './management-audit.js';
import { showManagementTasks } from './management-tasks.js';
import { showBackups } from './backups.js';
import { showConfigTransfer } from './config-transfer.js';
import { state } from '../core/state.js';
import { leaveCurrentRoute, onRouteLeave, setLeaveGuard } from '../core/router.js';
import { syncNavigation } from '../core/navigation.js';
import { pluginTabVisible, unloadPluginTabs } from '../core/plugins.js';
import { escapeHtml, showElement, toggleElement } from '../core/ui.js';

const sections = {
    overview: ['Übersicht', 'Deine Aufgaben', 'bi-grid'],
    events: ['Veranstaltungen', 'Termine und Anmeldungen', 'bi-calendar-event'],
    community: ['Community', 'Beiträge und Mitglieder', 'bi-people'],
    website: ['Website', 'MiniPage und Design', 'bi-window'],
    discord: ['Discord', 'Bot und Server', 'bi-discord'],
    extensions: ['Erweiterungen', 'Spiele und Plugins', 'bi-puzzle'],
    system: ['System', 'Betrieb und Sicherheit', 'bi-sliders']
};

const tools = {
    rules: { parent: 'system', title: 'Automatische Regeln', allowed: access => access.isAdmin, show: showManagementRules },
    audit: { parent: 'system', title: 'Aktivitätsverlauf', allowed: access => access.isAdmin, show: showManagementAudit },
    backup: { parent: 'system', title: 'Sicherung und Wiederherstellung', allowed: access => access.isAdmin, show: showBackups },
    tasks: { parent: 'events', title: 'Offene Aufgaben', allowed: access => access.canOrganize, show: showManagementTasks },
    import: { parent: 'system', title: 'Einstellungen übertragen', allowed: access => access.isAdmin, show: showConfigTransfer }
};

const el = name => document.getElementById('management-' + name);
let generation = 0;
let guardCheck;
let watched = false;

export function clearManagement() {
    generation++;
    const content = el('content');
    if (content) content.innerHTML = '';
    const nav = el('nav');
    if (nav) nav.innerHTML = '';
}

function lostAccess(user, access) {
    return (user.isAdmin && !access.isAdmin) || (user.canOrganize && !access.canOrganize) ||
        user.permissions?.some(key => !access.permissions.includes(key));
}

function forgetAccess(user) {
    if (state.currentUser !== user) return;
    clearManagement();
    Object.assign(user, { permissions: [], canOrganize: false, isAdmin: false });
    state.cachedRoles = [];
    state.botSettings = null;
    setLeaveGuard(null);
    // Let editors stop autosave and release beforeunload guards before the forced reload.
    leaveCurrentRoute();
    unloadPluginTabs();
    syncNavigation(user);
    // Drop previously rendered privileged pages and private data in module closures,
    // including third-party plugin state, even if a document has unsaved changes.
    document.querySelectorAll('.app-section').forEach(section => { section.style.display = 'none'; });
    history.replaceState(null, '', '#events');
    window.location.reload?.();
}

async function currentAccess() {
    if (guardCheck) return guardCheck;
    const user = state.currentUser;
    if (!user) return null;
    guardCheck = (async () => {
        const response = await fetch('/api/management/access', { cache: 'no-store' });
        if (state.currentUser !== user) return null;
        if (response.status === 401 || response.status === 403) {
            if (user.isAdmin || user.permissions?.length || user.canOrganize) forgetAccess(user);
            return null;
        }
        if (!response.ok) throw new Error('Zugriff konnte nicht geprüft werden.');
        const access = await response.json();
        if (state.currentUser !== user) return null;
        if (lostAccess(user, access)) {
            forgetAccess(user);
            return null;
        }
        const { permissions, isAdmin, canOrganize } = access;
        Object.assign(user, { permissions, isAdmin, canOrganize });
        syncNavigation(user);
        return access;
    })().finally(() => { guardCheck = null; });
    return guardCheck;
}

export function watchManagementAccess() {
    if (watched) return;
    watched = true;
    function check() {
        const user = state.currentUser;
        if (document.hidden || user?.privacyRequired || !(user?.isAdmin || user?.permissions?.length || user?.canOrganize)) return;
        // A network interruption is not a revocation. Protected reads and writes
        // still fail closed at the server. Try again on the next visible check.
        currentAccess().catch(() => {});
    }
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', event => { if (event.persisted) check(); });
    window.addEventListener('online', check);
    window.setInterval(check, 45000);
}

function sectionLink(id, current) {
    const [label, subtitle, icon] = sections[id];
    return `<a class="settings-nav-item" href="#management/${id}"${id === current ? ' aria-current="page"' : ''}>
        <i class="bi ${icon}" aria-hidden="true"></i><span class="settings-nav-text">
        <span class="settings-nav-label">${label}</span><span class="settings-nav-sub">${subtitle}</span></span></a>`;
}

function action(hash, title, description, icon) {
    return `<a class="management-link glass-card" href="#${escapeHtml(hash)}">
        <i class="bi ${icon}" aria-hidden="true"></i><span><strong>${escapeHtml(title)}</strong>
        <span class="text-secondary">${escapeHtml(description)}</span></span>
        <i class="bi bi-chevron-right" aria-hidden="true"></i></a>`;
}

function linksFor(area, access) {
    const { isAdmin, canOrganize, areas } = access;
    const can = key => isAdmin || access.permissions.includes(key);
    const rows = [];
    const add = (...args) => rows.push(action(...args));
    if ((area === 'overview' || area === 'events') && canOrganize) {
        add('management/tasks', 'Offene Aufgaben', 'Anmeldungen prüfen und Termine nachbereiten', 'bi-list-check');
    }
    if (area === 'overview') {
        for (const id of areas.filter(id => id !== 'overview')) add('management/' + id, ...sections[id]);
    } else if (area === 'events') {
        if (isAdmin) add('admin', 'Event-Dashboard', 'Alle Veranstaltungen und Vorlagen', 'bi-calendar3');
        if (canOrganize) add('event-management', 'Termine verwalten', 'Freigegebene Termine und Anmeldungen bearbeiten', 'bi-calendar-check');
        if (can('events.manage')) add(isAdmin ? 'event-editor/new' : 'event-management/new', 'Event erstellen', 'Neuen Termin planen', 'bi-plus-circle');
        if (can('insights.read')) add('insights', 'Auswertungen', 'Anwesenheit und Auslastung ansehen', 'bi-graph-up');
        if (isAdmin) add('polls', 'Abstimmungen', 'Umfragen organisieren', 'bi-ui-checks-grid');
    } else if (area === 'community') {
        if (can('news.edit')) add('community/editor', 'Redaktion', 'Beiträge entwerfen und veröffentlichen', 'bi-pencil');
        if (can('comments.moderate')) {
            add('community', 'Beiträge moderieren', 'Diskussionen bei Beiträgen prüfen', 'bi-chat-dots');
            add('events', 'Event-Kommentare', 'Kommentare auf der jeweiligen Eventseite moderieren', 'bi-chat');
        }
        if (isAdmin) add('members', 'Mitglieder', 'Profile und Teilnahmen ansehen', 'bi-people');
    } else if (area === 'website') {
        add('website/editor', can('site.edit') ? 'MiniPage bearbeiten' : 'Design bearbeiten',
            can('site.edit') ? 'Inhalte für die Startseite gestalten' : 'Farben, Schriften und Logo festlegen', 'bi-window');
    } else if (area === 'discord' && isAdmin) {
        add('bot-control', 'Bot-Zentrale', 'Automatische Nachrichten und Erinnerungen', 'bi-robot');
        add('system/discord', 'Discord-Server', 'Bot, Rollen und Kanäle konfigurieren', 'bi-discord');
    } else if (area === 'extensions') {
        if (isAdmin) add('system/plugins', 'Plugins', 'Erweiterungen verwalten', 'bi-puzzle');
        if (can('games.manage') && pluginTabVisible('spielesuche')) {
            add('p/spielesuche', 'Spielesuche', 'Offene Spielrunden verwalten', 'bi-controller');
        }
    } else if (area === 'system' && isAdmin) {
        add('system', 'Einstellungen', 'Status und Konfiguration überprüfen', 'bi-sliders');
        add('system/roles', 'Rollen', 'Berechtigungen zuweisen', 'bi-person-check');
        add('management/rules', 'Automatische Regeln', 'Bedingungen festlegen und Aktionen testen', 'bi-diagram-3');
        add('management/audit', 'Aktivitätsverlauf', 'Audit-Log durchsuchen und Diagnose aufrufen', 'bi-journal-text');
        add('management/backup', 'Sicherungen', 'Zeitplan und Wiederherstellung prüfen', 'bi-database-check');
        add('management/import', 'Einstellungen übertragen', 'JSON-Datei exportieren oder vorab prüfen', 'bi-file-earmark-arrow-up');
        add('system/privacy', 'Datenschutz', 'Datenschutzerklärung verwalten', 'bi-file-earmark-lock');
    }
    return rows.length ? `<div class="management-links">${rows.join('')}</div>` :
        '<p class="text-secondary">Die Spielesuche ist derzeit nicht verfügbar.</p>';
}

export async function showManagement(area = 'overview') {
    clearManagement();
    const token = generation;
    onRouteLeave(clearManagement);
    showElement(el('section'));
    el('heading').textContent = 'Verwaltung';
    el('content').innerHTML = '<p role="status">Berechtigungen werden geprüft …</p>';
    toggleElement(el('back'), false);
    try {
        const access = await currentAccess();
        if (generation !== token) return;
        if (!access) {
            window.location.hash = '#events';
            return;
        }
        const tool = Object.hasOwn(tools, area) ? tools[area] : null;
        const parent = tool?.parent || area;
        if (!Object.hasOwn(sections, parent) || !access.areas.includes(parent) || (tool && !tool.allowed(access))) {
            window.location.hash = '#management';
            return;
        }
        el('nav').innerHTML = access.areas.map(id => sectionLink(id, parent)).join('');
        el('nav').querySelector?.('[aria-current]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        el('heading').textContent = tool?.title || sections[area][0];
        el('back').setAttribute('href', tool ? '#management/' + parent : '#management');
        el('return').textContent = tool ? 'Zurück zu ' + sections[parent][0] : 'Zur Übersicht';
        toggleElement(el('back'), area !== 'overview');
        el('heading').focus?.({ preventScroll: true });
        if (tool) return await tool.show(access);
        el('content').innerHTML = linksFor(area, access);
    } catch {
        if (generation === token) el('content').innerHTML = '<p role="alert">Die Verwaltung konnte nicht geladen werden. Bitte lade die Seite erneut.</p>';
    }
}
