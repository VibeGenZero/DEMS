/**
 * One set of links, badges and plugin tabs for the classic navbar and sidebar.
 * Desktop layout is CSS only. Links keep their hashes and the router owns
 * navigation, including the guard for unsaved editor changes.
 */
import { uiText } from './messages.js';
import { registerActions } from './actions.js';
import { closeMobileMenu, markMobileNavigation, openMobileMenu } from './mobile-navigation.js';
import { placeNavMarker, syncNavbarHeight } from './tab-glider.js';

const SECTIONS = {
    home: {},
    events: { children: ['event', 'event-reports', 'event-library'] },
    polls: { children: ['poll'] },
    profile: {},
    community: { group: 'nav.communityGroup' },
    directory: { group: 'nav.communityGroup' },
    groups: { group: 'nav.communityGroup' },
    admin: { group: 'nav.manage', admin: true, children: ['management', 'event-management', 'members', 'member', 'bot-control', 'insights', 'system', 'event-editor'] },
    website: { group: 'nav.manage', any: ['site.edit', 'site.design'] },
    debug: { group: 'nav.helpGroup', debug: true },
    info: { group: 'nav.helpGroup', public: true, children: ['news', 'privacy'] }
};

export function navigationSection(route, param) {
    if (route === 'p') return `p-${param}-section`;
    const parent = Object.keys(SECTIONS).find(key => SECTIONS[key].children?.includes(route));
    return (parent || route) + '-section';
}

// Check the state set on the badge itself. On a phone its parent is normally
// folded away, so layout measurements always report a hidden badge.
function navigationBadge(link) {
    const node = link.querySelector?.('.badge, .nav-dot');
    if (!node || node.style.display === 'none' || (!node.style.display && node.classList.contains('is-hidden'))) return {};
    const value = node.textContent.trim();
    return node.classList.contains('nav-dot') ? { notice: value } : { badge: value };
}

// Only direct text nodes supply the link label. The badge has its own text.
export function navigationItems() {
    const links = [...document.querySelectorAll('#main-navbar .nav-link')];
    return links.filter(link => link.getAttribute('data-section')).map(link => {
        const section = link.getAttribute('data-section');
        const group = section.startsWith('p-') ? 'nav.pluginGroup' : SECTIONS[section.replace(/-section$/, '')]?.group;
        return {
            link, section, hash: link.getAttribute('href'),
            group: group ? uiText(group) : '',
            label: [...(link.childNodes || [])].filter(node => node.nodeType === 3).map(node => node.textContent).join('').trim(),
            icon: link.querySelector?.('.bi')?.className.split(' ').find(name => name.startsWith('bi-')),
            visible: link.closest?.('li')?.style.display !== 'none',
            ...navigationBadge(link)
        };
    });
}

export function markNavigation(route, param) {
    const section = navigationSection(route, param);
    markMobileNavigation(section);
    for (const { link, label, section: target } of navigationItems()) {
        if (label) link.title = label;
        link.querySelector?.('.bi')?.setAttribute('aria-hidden', 'true');
        if (target === section) {
            link.classList.add('active');
            link.setAttribute?.('aria-current', 'page');
        } else {
            link.classList.remove('active');
            link.removeAttribute?.('aria-current');
        }
    }
}

const unsaved = new Map();

function readLocal(key) {
    if (unsaved.has(key)) return unsaved.get(key);
    try { return localStorage.getItem(key); } catch { return null; }
}

function saveLocal(key, value) {
    try {
        localStorage.setItem(key, value);
        unsaved.delete(key);
    } catch {
        unsaved.set(key, value);
    }
}

function applySidebarState(collapsed) {
    document.documentElement.setAttribute('data-sidebar-collapsed', String(collapsed));
    const button = document.getElementById('sidebar-toggle');
    button.setAttribute('aria-expanded', String(!collapsed));
    const label = uiText(collapsed ? 'nav.expand' : 'nav.collapse');
    button.setAttribute('aria-label', label);
    button.title = label;
}

function applyMode(value) {
    const mode = value === 'sidebar' ? 'sidebar' : 'classic';
    document.documentElement.setAttribute('data-navigation', mode);
    document.getElementById('navigation-choice').value = mode;
    syncNavbarHeight();
    placeNavMarker(false);
    return mode;
}

export function setNavigationChoice(value) {
    saveLocal('dems_navigation', applyMode(value));
}

function toggleSidebar() {
    const collapsed = document.documentElement.getAttribute('data-sidebar-collapsed') !== 'true';
    applySidebarState(collapsed);
    saveLocal('dems_sidebar_collapsed', String(collapsed));
}

export function navigationVisible(id, user) {
    if (!Object.hasOwn(SECTIONS, id)) return false;
    if (id === 'admin' && (user?.permissions?.length || user?.canOrganize)) return true;
    const rules = SECTIONS[id];
    return Boolean(rules.public || (user && (!rules.admin || user.isAdmin) && (!rules.debug || window.DEBUG_MODE)
        && (!rules.any || user.isAdmin || rules.any.some(key => user.permissions?.includes(key)))
        && (!rules.permission || user.isAdmin || user.permissions?.includes(rules.permission))));
}

// Preserve the icon, notification badge and route. The initial German HTML
// remains readable before the application has initialized.
function localizeLabel(link, key) {
    const label = [...(link?.childNodes || [])].find(node => node.nodeType === 3 && node.textContent.trim());
    if (label) label.textContent = uiText('nav.' + key);
}

/** Logged-out pages always show just the brand and Info in the classic navbar. */
export function syncNavigation(user) {
    if (!user) closeMobileMenu();
    const link = document.getElementById('nav-admin').querySelector?.('a');
    if (link) {
        const delegated = user && !user.isAdmin;
        link.setAttribute('href', delegated ? '#management' : '#admin');
        localizeLabel(link, delegated ? 'manage' : 'admin');
    }
    for (const id of Object.keys(SECTIONS)) {
        const item = document.getElementById('nav-' + id);
        if (id !== 'admin') localizeLabel(item.querySelector?.('a'), id);
        item.style.display = navigationVisible(id, user) ? 'block' : 'none';
    }
    for (const item of document.querySelectorAll('#mobile-navigation > a, #mobile-navigation > button')) {
        const name = item.dataset.mobileSection?.replace(/-section$/, '') || 'search';
        localizeLabel(item, name);
    }
    document.documentElement.setAttribute('data-mobile-navigation', String(Boolean(user)));
    applySidebarState(readLocal('dems_sidebar_collapsed') === 'true');
    applyMode(user && readLocal('dems_navigation'));
}

registerActions({
    openMobileMenu: el => openMobileMenu(el, navigationItems),
    setNavigationChoice: el => setNavigationChoice(el.value),
    toggleSidebar
});
