const { test, expect } = require('@playwright/test');
const { loginAs, navigate, waitForDialog, watchErrors } = require('./helpers');

test('revoking a different browser clears the old profile at its next access and leaves this device signed in', async ({ browser, page, baseURL }) => {
    const second = await browser.newPage({ baseURL, viewport: { width: 375, height: 812 }, isMobile: true });
    const firstErrors = watchErrors(page);
    const secondErrors = watchErrors(second);
    try {
        await loginAs(page, 'member');
        await loginAs(second, 'member');
        const { reference } = await (await second.request.get('/auth/session')).json();
        await navigate(second, 'profile');
        await navigate(page, 'profile');
        await page.locator('#sessions-load').click();
        const button = page.locator('#sessions-list [data-reference="' + reference + '"]');
        await expect(button).toBeVisible();
        for (const width of [1440, 375]) {
            for (const colorScheme of ['light', 'dark']) {
                await page.setViewportSize({ width, height: 900 });
                await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            }
        }
        await button.focus();
        await page.keyboard.press('Enter');
        await waitForDialog(page, '#confirmModal');
        await page.locator('#confirm-modal-ok').click();
        await expect(button).toHaveCount(0);
        await expect(page.locator('#sessions-load')).toBeFocused();
        await second.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(second.locator('#login-section')).toBeVisible();
        await expect(second.locator('#profile-section')).toBeHidden();
        await expect(page.locator('#sessions-list')).toContainText('Diese Sitzung');
        expect([...firstErrors, ...secondErrors]).toEqual([]);
    } finally { await second.close(); }
});
