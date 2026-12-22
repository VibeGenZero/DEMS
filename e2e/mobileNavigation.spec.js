/** Mobile navigation, including fixed controls that compete for the same space. */
const { test, expect } = require('@playwright/test');
const { loginAs, openMenu, waitForDialog, watchErrors, tabKey } = require('./helpers');

const nav = page => page.locator('#mobile-navigation');
const more = page => nav(page).getByRole('button', { name: 'Mehr' });
const current = page => nav(page).locator('[aria-current="page"]');

async function expectNoOverflow(page) {
    const overflow = await page.evaluate(() => [document.documentElement, document.body, document.getElementById('mobile-navigation')]
        .map(node => node.scrollWidth - node.clientWidth));
    expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
}

for (const width of [320, 390]) {
    test(`registration and final form field stay above the navigation at ${width}px`, async ({ page, isMobile }) => {
        test.skip(!isMobile, 'phone layout');
        const errors = watchErrors(page);
        await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await loginAs(page, 'newbie');
        await page.evaluate(() => { location.hash = '#event/dev-event-form'; });
        const register = page.locator('#register-btn');
        await expect(register).toBeVisible();
        await expect(current(page)).toHaveText('Events');
        const bar = await nav(page).boundingBox();
        const action = await page.locator('#sidebar-action-area').boundingBox();
        expect(action.y + action.height).toBeLessThanOrEqual(bar.y + 1);
        await register.click();
        await expect(page.locator('#form-field-0')).toBeFocused();
        const last = page.locator('#dynamic-form-fields :is(input, select, textarea):visible').last();
        await last.evaluate(field => field.scrollIntoView({ block: 'end', behavior: 'instant' }));
        const field = await last.boundingBox();
        expect(field.y).toBeGreaterThanOrEqual(0);
        expect(field.y + field.height).toBeLessThanOrEqual(action.y + 1);
        await expect(last).toBeInViewport({ ratio: 1 });
        await expectNoOverflow(page);
        expect(errors).toEqual([]);
    });
}

for (const colorScheme of ['light', 'dark']) {
    test(`${colorScheme} appearance, keyboard focus, search and active destinations`, async ({ page, isMobile, browserName }) => {
        const errors = watchErrors(page);
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await page.setViewportSize(isMobile ? { width: 375, height: 812 } : { width: 1440, height: 900 });
        await page.addInitScript(() => localStorage.setItem('dems_boot_ts', String(Date.now())));
        await page.goto('/');
        await expect(page.locator('#login-section')).toBeVisible();
        await expect(nav(page)).toBeHidden();
        await loginAs(page, 'member');
        if (isMobile) {
            await nav(page).getByRole('link', { name: 'Start' }).click();
            await expect(current(page)).toHaveText('Start');
            await expect(page.locator('#home-title')).toBeFocused();
            await current(page).focus();
            await page.keyboard.press(tabKey(browserName));
            await expect(nav(page).getByRole('link', { name: 'Events' })).toBeFocused();
            await page.keyboard.press(tabKey(browserName));
            await expect(nav(page).getByRole('button', { name: 'Suche' })).toBeFocused();
            await page.keyboard.press('Enter');
            await expect(page.locator('#events-search')).toBeFocused();
            await expect(page.locator('#events-search')).toBeInViewport();
            await expect(current(page)).toHaveText('Events');
            // A keyboard that resizes the layout leaves far less vertical space.
            await page.setViewportSize({ width: 375, height: 360 });
            await openMenu(page);
            await nav(page).getByRole('button', { name: 'Suche' }).click();
            await expect(page.locator('#navContent')).toBeHidden();
            await expect(page.locator('#events-search')).toBeFocused();
            const field = await page.locator('#events-search').boundingBox();
            expect(field.y + field.height).toBeLessThanOrEqual((await nav(page).boundingBox()).y);
            await page.setViewportSize({ width: 375, height: 812 });
            await more(page).focus();
            await page.keyboard.press('Space');
            const menu = await waitForDialog(page, '#mobileMenuModal');
            await expect(menu.locator('[href="#admin"]')).toHaveCount(0);
            await page.keyboard.press('Escape');
            await expect(more(page)).toBeFocused();
            await expect(more(page)).toHaveCSS('outline-style', 'solid');
            await expectNoOverflow(page);
        } else {
            await expect(nav(page)).toBeHidden();
            await expect(page.locator('#nav-events')).toBeVisible();
        }
        expect(errors).toEqual([]);
    });
}

test('More follows late and removed plugin destinations without losing keyboard focus', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone layout');
    const errors = watchErrors(page);
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    await page.route('**/api/plugins', async route => { await delayed; await route.continue(); });
    await loginAs(page, 'admin');
    await more(page).click();
    const menu = await waitForDialog(page, '#mobileMenuModal');
    const profile = menu.locator('[href="#profile"]');
    const plugin = menu.locator('[href="#p/event-submissions"]');
    await profile.focus();
    await expect(plugin).toHaveCount(0);
    const headings = menu.locator('.nav-group-title');
    await expect(headings).toHaveText(['Verwaltung', 'Community', 'Hilfe und Info']);
    await expect(menu.locator('[href="#info"] .nav-dot')).toBeVisible();
    release();
    await expect(page.locator('#nav-p-event-submissions-link')).toHaveCount(1);
    await expect(plugin).toBeVisible();
    await expect(headings).toHaveText(['Verwaltung', 'Community', 'Hilfe und Info', 'Erweiterungen']);
    const sourceBadge = page.locator('#nav-p-event-submissions-badge');
    await expect(sourceBadge).toHaveText(/^[1-9]/);
    await expect(plugin.locator('.badge')).toHaveText(await sourceBadge.textContent());
    await expect(profile).toBeFocused();
    await sourceBadge.evaluate(badge => { badge.textContent = '99+'; });
    await expect(plugin.locator('.badge')).toHaveText('99+');
    await expect(profile).toBeFocused();
    await sourceBadge.evaluate(badge => { badge.style.display = 'none'; });
    await expect(plugin.locator('.badge')).toHaveCount(0);
    await plugin.focus();
    // Simulate the change locally so other browsers still see the configured plugin.
    await page.evaluate(async () => (await import('/js/core/plugins.js')).setPluginPageEnabled('event-submissions', false));
    await expect(plugin).toHaveCount(0);
    await expect(menu.getByRole('button', { name: 'Schließen' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(more(page)).toBeFocused();
    await expect(menu.locator('a')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('More survives news, rotation and browser Back with a dialog open', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone layout');
    const errors = watchErrors(page);
    await page.addInitScript(() => localStorage.setItem('dems_boot_ts', String(Date.now())));
    await page.goto('/auth/dev-login/admin');
    const news = await waitForDialog(page, '#updatesModal');
    await news.locator('.modal-footer .btn-accent').click();
    await expect(news).toBeHidden();
    await more(page).click();
    const menu = await waitForDialog(page, '#mobileMenuModal');
    await expect(menu.locator('[href="#admin"]')).toBeVisible();
    await expect(menu.locator('[href="#website/editor"]')).toBeVisible();
    await menu.locator('[href="#profile"]').click();
    await expect(menu).toBeHidden();
    await expect(current(page)).toHaveText('Mehr');
    await page.setViewportSize({ width: 844, height: 390 });
    await more(page).click();
    await waitForDialog(page, '#mobileMenuModal');
    await expect(menu.locator('[aria-current="page"]')).toHaveAttribute('href', '#profile');
    await page.goBack();
    await expect(menu).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await more(page).click();
    await waitForDialog(page, '#mobileMenuModal');
    await menu.getByRole('button', { name: 'Schließen' }).click();
    await expect(menu).toBeHidden();
    await expect(more(page)).toBeFocused();
    await expectNoOverflow(page);
    expect(errors).toEqual([]);
});
