/**
 * Shared steps of the browser smoke tests.
 */
const { expect } = require('@playwright/test');
const { version } = require('../updates.json');

/**
 * Collect uncaught errors and console errors of a page. Failed resource loads
 * (e.g. Discord avatars without network) are ignored.
 *
 * @param {import('@playwright/test').Page} page -> Page to watch.
 * @returns {string[]} -> Live list of error messages.
 */
function watchErrors(page) {
    const errors = [];
    page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
    page.on('console', msg => {
        if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) errors.push(`console: ${msg.text()}`);
    });
    return errors;
}

/**
 * Log in as a dev mock persona and wait for the event overview.
 *
 * @param {import('@playwright/test').Page} page -> Page.
 * @param {string} personaId -> admin | raider | member | newbie.
 * @returns {Promise<void>}
 */
async function loginAs(page, personaId) {
    await page.addInitScript((currentVersion) => {
        // Skip the boot animation and the "Neuigkeiten" dialog; both would cover the page
        localStorage.setItem('dems_boot_ts', String(Date.now()));
        localStorage.setItem('dems_last_seen_version', currentVersion);
    }, version);
    await page.goto(`/auth/dev-login/${personaId}`);
    await expect(page.locator('#user-name')).not.toHaveText('');
    await expect(page.locator('#events-section')).toBeVisible();
    if (personaId === 'newbie') await closeWelcomeDialog(page);
}

/**
 * Wait until a Bootstrap dialog has finished opening. Bootstrap ignores hide()
 * while the fade-in runs (its own check is `_isTransitioning`), so a click on
 * "close" right after the dialog became visible gets lost now and then.
 *
 * @param {import('@playwright/test').Page} page -> Page.
 * @param {string} selector -> Selector of the .modal element, e.g. "#confirmModal".
 * @returns {Promise<import('@playwright/test').Locator>} -> The open dialog.
 */
async function waitForDialog(page, selector) {
    const dialog = page.locator(selector);
    await expect(dialog).toBeVisible();
    await page.waitForFunction((modalSelector) => {
        const instance = window.bootstrap.Modal.getInstance(document.querySelector(modalSelector));
        return Boolean(instance) && instance._isTransitioning === false;
    }, selector);
    return dialog;
}

/**
 * The first login shows a welcome dialog (shown once per user, so it may
 * already be gone when another viewport logged in first).
 *
 * @param {import('@playwright/test').Page} page -> Page.
 * @returns {Promise<void>}
 */
async function closeWelcomeDialog(page) {
    const dialog = page.locator('#firstLoginModal');
    const shown = await dialog.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false);
    if (!shown) return;
    await waitForDialog(page, '#firstLoginModal');
    await dialog.locator('button.btn-accent').click();
    await expect(dialog).toBeHidden();
}

/**
 * Open the navigation (folded on the phone viewport) if needed.
 *
 * @param {import('@playwright/test').Page} page -> Page.
 * @param {'more' | 'account'} [group] -> Optional desktop destination group.
 * @returns {Promise<void>}
 */
async function openMenu(page, group) {
    const toggler = page.locator('.navbar-toggler');
    if (await toggler.isVisible() && !(await page.locator('#navContent').isVisible())) {
        await toggler.click();
        // "show" comes after the animation; Bootstrap ignores toggles while it runs
        await expect(page.locator('#navContent')).toHaveClass(/\bshow\b/);
    }
    if (!group) return;
    const trigger = page.locator(`#nav-${group}-toggle`);
    if (await trigger.isVisible() && await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
}

/**
 * Fold the navigation again on the phone viewport; the open menu covers the page.
 *
 * @param {import('@playwright/test').Page} page -> Page.
 * @returns {Promise<void>}
 */
async function closeMenu(page) {
    const toggler = page.locator('.navbar-toggler');
    if (await toggler.isVisible() && await page.locator('#navContent').isVisible()) {
        // A destination can already have started the closing transition.
        if (await toggler.getAttribute('aria-expanded') === 'true') {
            await expect(page.locator('#navContent')).toHaveClass(/\bshow\b/);
            await toggler.click();
        }
        await expect(page.locator('#navContent')).toBeHidden();
    }
}

const ADMIN_TOOLBAR_ROUTES = new Set(['members', 'insights', 'bot-control', 'system']);

/**
 * Go to a section through the navigation, like a user does.
 *
 * @param {import('@playwright/test').Page} page -> Page.
 * @param {string} route -> Hash route, e.g. "profile".
 * @returns {Promise<void>}
 */
async function navigate(page, route) {
    if (ADMIN_TOOLBAR_ROUTES.has(route)) {
        if (!(await page.locator('#admin-section').isVisible())) {
            await navigate(page, 'admin');
        }
        if (route === 'bot-control') await page.locator('#admin-tools-toggle').click();
        await page.locator(`#admin-section .admin-toolbar a[href="#${route}"]`).click();
        await expect(page.locator(`#${route}-section`)).toBeVisible();
        return;
    }
    const link = page.locator(`#navContent a.nav-link[href="#${route}"]`);
    await openMenu(page);
    if (!(await link.isVisible())) await openMenu(page, route === 'profile' ? 'account' : 'more');
    await link.click();
    await expect(page.locator(`#${route}-section`)).toBeVisible();
    await closeMenu(page);
}

/**
 * Leave the event editor through "Zurück" of its top bar. With unsaved input
 * the editor asks first; the question is answered with "Verwerfen".
 *
 * @param {import('@playwright/test').Page} page -> Page showing the editor.
 * @returns {Promise<void>} -> Resolves when the editor is gone.
 */
async function closeEditor(page) {
    const section = page.locator('#event-editor-section');
    const question = page.locator('#confirmModal');
    await section.locator('.editor-topbar [data-click="closeEventEditor"]').click();
    await Promise.race([
        question.waitFor({ state: 'visible' }),
        section.waitFor({ state: 'hidden' })
    ]);
    if (await question.isVisible()) {
        await waitForDialog(page, '#confirmModal');
        await expect(page.locator('#confirm-modal-text')).toHaveText('Ungespeicherte Änderungen verwerfen?');
        await page.locator('#confirm-modal-ok').click();
    }
    await expect(section).toBeHidden();
}

/** macOS WebKit includes links and buttons in the native tab loop with Option held. */
function tabKey(browserName, reverse = false) {
    const option = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+' : '';
    return option + (reverse ? 'Shift+Tab' : 'Tab');
}

module.exports = { watchErrors, loginAs, openMenu, closeMenu, navigate, waitForDialog, closeEditor, tabKey };
