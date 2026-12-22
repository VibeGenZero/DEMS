/** The classic menu and desktop sidebar share one set of links and badges. */
const { test, expect } = require('@playwright/test');
const { watchErrors, loginAs, navigate, waitForDialog, openMenu } = require('./helpers');

const mode = page => page.locator('#navigation-choice');
const toggle = page => page.locator('#sidebar-toggle');
const active = page => page.locator('#main-navbar a[data-section][aria-current="page"]');

async function expectLayout(page) {
    const outside = await page.evaluate(() => {
        const nav = document.getElementById('navigation-list');
        const edge = nav.getBoundingClientRect().right;
        const main = [...document.querySelectorAll('.app-section')].find(section => section.offsetWidth);
        return {
            sidebar: nav.scrollWidth > nav.clientWidth + 1,
            page: document.body.scrollWidth > document.documentElement.clientWidth + 1,
            overlap: edge > main.getBoundingClientRect().left + 1
        };
    });
    expect(outside).toEqual({ sidebar: false, page: false, overlap: false });
}

for (const colorScheme of ['light', 'dark']) {
    test(`desktop choice, keyboard, old links and responsive fallback in ${colorScheme}`, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        if (isMobile) {
            await page.setViewportSize({ width: 375, height: 844 });
            await page.addInitScript(() => localStorage.setItem('dems_navigation', 'sidebar'));
        }
        await loginAs(page, 'member');
        await navigate(page, 'profile');
        if (isMobile) {
            await expect(mode(page)).toBeHidden();
            await openMenu(page);
            await expect(toggle(page)).toBeHidden();
            await expect(active(page)).toHaveAttribute('href', '#profile');
            expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(375);
            expect(errors).toEqual([]);
            return;
        }
        await expect(mode(page)).toHaveValue('classic');
        await mode(page).selectOption('sidebar');
        await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
        await toggle(page).focus();
        await page.keyboard.press('Space');
        await expect(toggle(page)).toHaveAccessibleName('Seitenleiste ausklappen');
        await expect(toggle(page)).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(page.locator('#nav-home a')).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(page.locator('#nav-events a')).toBeFocused();
        await expect(page.locator('#nav-events a')).toHaveCSS('outline-style', 'solid');
        await page.reload();
        await expect(mode(page)).toHaveValue('sidebar');
        await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('#nav-events a')).toHaveAccessibleName('Events');
        await expect(page.locator('#nav-admin')).toBeHidden();
        await page.goto('/#events/dev-event-open');
        await expect(page).toHaveURL(/#event\/dev-event-open$/);
        await expect(page.locator('#detail-title')).not.toBeEmpty();
        await expect(active(page)).toHaveAttribute('href', '#events');
        await toggle(page).click();
        await expectLayout(page);
        await navigate(page, 'profile');
        await mode(page).selectOption('classic');
        await expect(toggle(page)).toBeHidden();
        await expect(page.locator('#nav-account-toggle')).toBeVisible();
        await expect(page.locator('#nav-account-menu [aria-current="page"]')).toHaveAttribute('href', '#profile');
        await navigate(page, 'events');
        await expect(page.locator('#nav-marker')).toBeVisible();
        expect(errors).toEqual([]);
    });
}

test('the sidebar respects the editor guard and sticky header', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop sidebar');
    const errors = watchErrors(page);
    await page.addInitScript(() => localStorage.setItem('dems_navigation', 'sidebar'));
    await loginAs(page, 'admin');
    await navigate(page, 'admin');
    await page.locator('[data-click="showCreateEvent"]').first().click();
    await expect(active(page)).toHaveAttribute('href', '#admin');
    // The first preview appears after the editor has loaded its initial values.
    await expect(page.locator('#wizard-preview-card .event-card')).toBeVisible();
    await page.locator('#event-title').fill('Meine Spielrunde');
    await expect(page.locator('#event-editor-saved')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    const offset = await page.evaluate(() => document.querySelector('.editor-topbar').getBoundingClientRect().top -
        document.querySelector('#main-navbar').getBoundingClientRect().bottom);
    expect(Math.abs(offset)).toBeLessThan(2);
    await expectLayout(page);
    await page.locator('#nav-polls a').click();
    const modal = await waitForDialog(page, '#confirmModal');
    await modal.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(modal).toBeHidden();
    await expect(active(page)).toHaveAttribute('href', '#admin');
    await expect(page.locator('#event-title')).toHaveValue('Meine Spielrunde');
    await page.locator('#nav-polls a').click();
    await waitForDialog(page, '#confirmModal');
    await page.locator('#confirm-modal-ok').click();
    await expect(active(page)).toHaveAttribute('href', '#polls');
    expect(errors).toEqual([]);
});

test('late plugin tabs appear once, deactivate immediately and disappear at logout', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop sidebar');
    const errors = watchErrors(page);
    await page.addInitScript(() => localStorage.setItem('dems_navigation', 'sidebar'));
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    await page.route('**/api/plugins', async route => { await delayed; await route.continue(); });
    await loginAs(page, 'admin');
    const link = page.locator('#nav-p-event-submissions-link');
    await expect(toggle(page)).toBeVisible();
    await expect(link).toHaveCount(0);
    release();
    await expect(link).toBeVisible();
    await expect(page.locator('#nav-more-toggle')).toBeHidden();
    await link.click();
    await expect(active(page)).toHaveAttribute('href', '#p/event-submissions');
    await page.goto('/#system/plugins');
    await expect(link).toBeVisible();
    // Simulate the server response so other workers keep the same plugin list.
    await page.route('**/api/admin/plugins/event-submissions/enabled', route => {
        const enabled = route.request().postDataJSON().enabled;
        return route.fulfill({ json: { plugin: { id: 'event-submissions', name: 'Event einreichen', official: true,
            status: enabled ? 'on' : 'off', statusText: enabled ? 'An' : 'Aus', enabled } } });
    });
    const checkbox = page.locator('#plugin-event-submissions-enabled');
    await checkbox.uncheck();
    await expect(link).toHaveCount(0);
    await checkbox.check();
    await expect(link).toHaveCount(1);
    const ids = await page.locator('#main-navbar [id]').evaluateAll(nodes => nodes.map(node => node.id));
    expect(new Set(ids).size).toBe(ids.length);
    await openMenu(page, 'account');
    await page.locator('#logout-btn').click();
    await expect(page.locator('#login-section')).toBeVisible();
    await expect(toggle(page)).toBeHidden();
    await expect(page.locator('#nav-events')).toBeHidden();
    await expect(link).toHaveCount(0);
    expect(errors).toEqual([]);
});
