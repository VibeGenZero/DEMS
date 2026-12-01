/**
 * Boot screen (design 2026-12-01): the dots form the boot text and the app
 * starts, also when the server info fails or motion is reduced. These tests
 * start without dems_boot_ts, so the boot screen really plays.
 */
const { test, expect } = require('@playwright/test');
const { watchErrors } = require('./helpers');

test('the boot dots end in the app without errors', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/');
    await expect(page.locator('#loading-screen')).toBeHidden({ timeout: 6000 });
    await expect(page.locator('#app')).toBeVisible();
    await expect(page.locator('#boot-title')).toHaveText('DEM_SYSTEM');
    expect(errors).toEqual([]);
});

test('a failing server info still ends the boot', async ({ page }) => {
    await page.route('**/api/server-info', route => route.abort());
    await page.goto('/');
    await expect(page.locator('#loading-screen')).toBeHidden({ timeout: 6000 });
});

test('reduced motion shows the text at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('#loading-screen')).toBeHidden({ timeout: 2000 });
});
