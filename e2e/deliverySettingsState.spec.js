const { test, expect } = require('@playwright/test');
const { loginAs, navigate, watchErrors } = require('./helpers');

const url = '/api/user/notifications/settings';

test('keyboard delivery settings persist across themes and synchronize the classic switches', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    const { frequency, quiet, channels } = await (await page.request.get(url)).json();
    await navigate(page, 'profile');
    const details = page.locator('#delivery-options summary');
    try {
        await details.press('Enter');
        await page.locator('#delivery-frequency').selectOption('daily');
        await page.locator('#delivery-quiet').check();
        await page.locator('#delivery-start').fill('22:00');
        await page.locator('#delivery-end').fill('07:00');
        const changes = page.locator('#delivery-change-discord');
        await changes.uncheck();
        await page.locator('#delivery-reminder-web').uncheck();
        const save = page.locator('#delivery-save');
        await save.press('Enter');
        await expect(page.locator('#delivery-preview')).toContainText('09:00');
        await expect(save).toBeFocused();
        await expect(page.locator('#notify-changes-toggle')).not.toBeChecked();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
        await page.setViewportSize({ width: 375, height: 812 });
        await page.emulateMedia({ colorScheme: 'light' });
        await page.reload();
        await details.click();
        await expect(page.locator('#delivery-frequency')).toHaveValue('daily');
        await expect(page.locator('#delivery-reminder-web')).not.toBeChecked();
        await expect(page.locator('#delivery-start')).toHaveValue('22:00');
        await page.locator('#notify-changes-toggle').check();
        await expect(changes).toBeChecked();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
        expect(errors).toEqual([]);
    } finally {
        const { token } = await (await page.request.get('/api/csrf-token')).json();
        await page.request.put(url, { data: { frequency, quiet, channels }, headers: { 'X-CSRF-TOKEN': token } });
    }
});
