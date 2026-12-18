/**
 * Dev panel tests that change the shared server state: a simulated outage
 * and a planned maintenance show banners on every page. They run in their own
 * Playwright project after all other tests (playwright.config.js), on one
 * viewport only, so no parallel test meets the banners. The release tile
 * offers the switches only while their release (3.8.0) is the newest, so the
 * tests drive the dev endpoints behind them through `window.dems.api`.
 */
const { test, expect } = require('@playwright/test');
const { watchErrors, loginAs } = require('./helpers');

/** Call a dev endpoint from the page, with its session and CSRF token. */
async function dev(page, method, path, body) {
    // initDevPanel() builds the button and sets window.dems in one go
    await expect(page.locator('#dev-panel-button')).toBeVisible();
    const { status } = await page.evaluate(([m, p, b]) => window.dems.api(m, p, b), [method, path, body]);
    expect(status).toBe(200);
}

test('simulating a Discord-API outage shows the member banner', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    try {
        await dev(page, 'PUT', '/api/dev/services/discordApi', { state: 'down' });
        await page.reload();
        await expect(page.locator('#service-status-banner')).toBeVisible();
        await expect(page.locator('#service-status-banner')).toContainText('Discord antwortet gerade nicht zuverlässig');
    } finally {
        await dev(page, 'PUT', '/api/dev/services/discordApi', { state: 'ok' });
    }
    expect(errors).toEqual([]);
});

test('a planned maintenance shows its banner until it is ended', async ({ page }) => {
    await loginAs(page, 'member');
    try {
        await dev(page, 'POST', '/api/dev/maintenance', { startInMinutes: 2, durationMinutes: 30 });
        await page.reload();
        await expect(page.locator('#planned-maintenance-banner')).toBeVisible();
    } finally {
        await dev(page, 'DELETE', '/api/dev/maintenance');
    }
    await page.reload();
    await expect(page.locator('#planned-maintenance-banner')).toBeHidden();
});
