/** Phone shortcuts reuse the router, the event filter and the signed-in navbar links. */
import { registerActions } from './actions.js';
import { navigateTo } from './router.js';
import { syncNavbarHeight } from './tab-glider.js';
import { escapeHtml } from './ui.js';

const PRIMARY = ['home-section', 'events-section'];
let currentSection;
let menu;

function closeHeader() {
    // The original hamburger is still available, even on a short landscape screen.
    bootstrap.Collapse.getInstance(document.getElementById('navContent'))?.hide();
}

export function markMobileNavigation(section) {
    currentSection = section;
    const target = PRIMARY.includes(section) ? section : 'more';
    for (const element of document.querySelectorAll('#mobile-navigation [data-mobile-section]')) {
        if (element.dataset.mobileSection === target) element.setAttribute('aria-current', 'page');
        else element.removeAttribute('aria-current');
    }
}

function mobileLink(item, section) {
    const badge = item.badge ? `<span class="badge rounded-pill text-bg-danger">${escapeHtml(item.badge)}</span>` : '';
    const dot = item.notice ? `<span class="nav-dot"><span class="visually-hidden">${escapeHtml(item.notice)}</span></span>` : '';
    return `<a href="${escapeHtml(item.hash)}" data-click="followMobileLink"${item.section === section ? ' aria-current="page"' : ''}>
        <i class="bi ${escapeHtml(item.icon || 'bi-grid')}" aria-hidden="true"></i>${escapeHtml(item.label)}${badge}${dot}
    </a>`;
}

// Keep the personal links first. Empty groups disappear with their last link.
export function mobileMenuLinks(items, section) {
    const groups = new Map([['', []]]);
    for (const item of items) {
        if (!item.visible || PRIMARY.includes(item.section)) continue;
        const key = item.group || '';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(mobileLink(item, section));
    }
    return [...groups].map(([title, links]) => {
        const heading = title ? `<h3 class="nav-group-title">${escapeHtml(title)}</h3>` : '';
        return heading + links.join('');
    }).join('');
}

function updateMenuLinks() {
    if (!menu || menu.closing) return;
    const markup = mobileMenuLinks(menu.readItems(), currentSection);
    if (menu.markup === markup) return;
    const container = document.getElementById('mobile-menu-links');
    const active = container.contains(document.activeElement) && document.activeElement.getAttribute('href');
    menu.markup = markup;
    container.innerHTML = markup;
    if (active) {
        const next = [...container.querySelectorAll('a')].find(link => link.getAttribute('href') === active);
        (next || menu.dialog.querySelector('.btn-close')).focus();
    }
}

/** Reflect late plugin tabs and permission changes even while the dialog is open. */
export function openMobileMenu(trigger, readItems) {
    if (menu) return;
    closeHeader();
    const dialog = document.getElementById('mobileMenuModal');
    const modal = bootstrap.Modal.getOrCreateInstance(dialog);
    const observer = new MutationObserver(updateMenuLinks);
    menu = { modal, dialog, readItems, ready: false };
    updateMenuLinks();
    observer.observe(document.getElementById('navigation-list'), {
        childList: true, subtree: true, attributeFilter: ['href', 'style', 'class']
    });
    // A touch on iOS may not focus the button. initDialogMotion restores this focus.
    trigger.focus({ preventScroll: true });
    dialog.addEventListener('shown.bs.modal', () => {
        menu.ready = true;
        if (menu.closing) modal.hide();
    }, { once: true });
    dialog.addEventListener('hidden.bs.modal', () => {
        observer.disconnect();
        document.getElementById('mobile-menu-links').replaceChildren();
        menu = null;
    }, { once: true });
    modal.show();
}

export function closeMobileMenu() {
    if (!menu) return;
    // Bootstrap ignores hide() during the opening fade. Back can arrive that early.
    menu.closing = true;
    if (menu.ready) menu.modal.hide();
}

function followMobileLink(link) {
    closeHeader();
    if (!menu) return navigateTo(link.hash.slice(1));
    if (menu.closing) return;
    const { readItems } = menu;
    const visit = () => {
        if (readItems().some(item => item.visible && item.hash === link.hash)) navigateTo(link.hash.slice(1));
    };
    // Let Bootstrap remove its backdrop and focus trap before a leave guard opens.
    menu.dialog.addEventListener('hidden.bs.modal', visit, { once: true });
    closeMobileMenu();
}

function mobileEventSearch() {
    closeHeader();
    const focusSearch = () => {
        // A leave guard may have kept the editor open.
        if (window.location.hash !== '#events') return;
        const field = document.getElementById('events-search');
        field.focus({ preventScroll: true });
        field.scrollIntoView({ block: 'center', behavior: 'instant' });
    };
    if (window.location.hash === '#events') return focusSearch();
    // The router's earlier hashchange listener reveals the section synchronously.
    window.addEventListener('hashchange', focusSearch, { once: true });
    navigateTo('events');
}

export function initMobileNavigation() {
    document.getElementById('navContent').addEventListener('hidden.bs.collapse', syncNavbarHeight);
    // Browsers that shrink only the visual viewport still lay out fixed bars
    // behind the on-screen keyboard. Keep room for the focused control.
    const viewport = window.visualViewport;
    if (viewport) {
        const syncKeyboard = () => {
            const covered = viewport.scale === 1 ? Math.max(0, window.innerHeight - viewport.height) : 0;
            document.documentElement.style.setProperty('--keyboard-height', `${covered}px`);
        };
        viewport.addEventListener('resize', syncKeyboard);
        syncKeyboard();
    }
    const desktop = window.matchMedia('(min-width: 992px)');
    const nav = document.getElementById('main-navbar');
    const tools = nav.querySelector('.navbar-tools');
    // Keep visual and keyboard order identical. The phone needs search and
    // inbox outside the collapsed header, desktop puts them before the avatar.
    function adaptHeader() {
        closeMobileMenu();
        for (const toggle of nav.querySelectorAll('[data-bs-toggle="dropdown"]')) {
            bootstrap.Dropdown.getInstance(toggle)?.hide();
        }
        const target = nav.querySelector(desktop.matches ? '#auth-area' : '.navbar-toggler');
        if (tools && target) target.before(tools);
        if (desktop.matches) closeHeader();
        syncNavbarHeight();
    }
    adaptHeader();
    desktop.addEventListener('change', adaptHeader);
    nav.addEventListener('click', event => {
        if (!desktop.matches && event.target.closest('#navContent a[href], #logout-btn')) closeHeader();
    });
}

registerActions({ followMobileLink, mobileEventSearch });
