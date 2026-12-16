/**
 * Dev panel tests that change the shared server state: a simulated outage
 * and a planned maintenance show banners on every page. They run in their own
 * Playwright project after all other tests (playwright.config.js), on one
 * viewport only, so no parallel test meets the banners.
 */
const { test, expect } = require('@playwright/test');
const { watchErrors, loginAs, waitForDialog } = require('./helpers');
const { releases } = require('../updates.json');

async function openPanel(page) {
    await page.locator('#dev-panel-button').click();
    return waitForDialog(page, '#dev-panel');
}

test('simulating a Discord-API outage shows the member banner', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    const tile = panel.locator('#dev-tile-release');
    await expect(tile.locator('.dev-tile-title')).toContainText(`Neu in ${releases[0].version}`);
    const row = tile.locator('[data-service="discordApi"]');
    try {
        await row.locator('[data-state="down"]').click();
        await expect(row.locator('[data-state="down"]')).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
        await expect(page.locator('#service-status-banner')).toBeVisible();
        await expect(page.locator('#service-status-banner')).toContainText('Discord antwortet gerade nicht zuverlässig');
    } finally {
        await page.evaluate(() => window.dems.api('PUT', '/api/dev/services/discordApi', { state: 'ok' }));
    }
    expect(errors).toEqual([]);
});

test('the release tile plans a maintenance and ends it', async ({ page }) => {
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    const tile = panel.locator('#dev-tile-release');
    try {
        await tile.locator('[data-click="devMaintenance"][data-minutes="2"]').click();
        await expect(tile).toContainText('Wartung geplant');
        await page.keyboard.press('Escape');
        await expect(page.locator('#planned-maintenance-banner')).toBeVisible();
    } finally {
        await page.evaluate(() => window.dems.api('DELETE', '/api/dev/maintenance'));
    }
});
