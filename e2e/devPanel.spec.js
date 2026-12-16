/**
 * Dev panel (docs/superpowers/specs/2026-12-16-dev-panel-design.md): the
 * mock-mode toolbox opens from its button and Ctrl+Shift+D and shows every
 * tool at once.
 */
const { test, expect } = require('@playwright/test');
const { watchErrors, loginAs, waitForDialog } = require('./helpers');
const { releases } = require('../updates.json');

async function openPanel(page) {
    await page.locator('#dev-panel-button').click();
    return waitForDialog(page, '#dev-panel');
}

test('the dev panel opens from the button and the shortcut with every tile', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    for (const tile of ['persona', 'jump', 'tools', 'state']) {
        await expect(panel.locator(`#dev-tile-${tile}`)).toBeVisible();
    }
    await expect(panel.locator('#dev-tile-state pre')).toContainText('"username"');
    await page.screenshot({ path: testInfo.outputPath('dev-panel.png') });

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await page.keyboard.press('Control+Shift+D');
    await waitForDialog(page, '#dev-panel');
    expect(errors).toEqual([]);
});

test('the persona tile switches the user', async ({ page }) => {
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    const before = await page.locator('#user-name').textContent();
    await panel.locator('#dev-tile-persona a[href="/auth/dev-login/raider"]').click();
    await expect(page.locator('#user-name')).not.toHaveText(before);
});

test('the jump tile opens a section', async ({ page }) => {
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    await panel.locator('#dev-tile-jump [data-hash="#profile"]').click();
    await expect(panel).toBeHidden();
    await expect(page.locator('#profile-section')).toBeVisible();
});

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

test('the css picker names the element and its tokens', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    const tile = panel.locator('#dev-tile-picker');
    await tile.locator('[data-click="devPick"]').click();
    await expect(panel).toBeHidden();
    // The picker takes the innermost element under the pointer: the name inside the brand link
    const brand = page.locator('#nav-brand-name');
    await brand.click();
    await expect(panel).toBeVisible();
    await expect(tile.locator('.dev-pick-selector')).toHaveText('#nav-brand-name');
    await expect(tile.locator('.dev-pick-token').first()).toContainText('--');

    await tile.locator('#dev-pick-style').fill('opacity: 0.5');
    await tile.locator('[data-click="devPickApply"]').click();
    expect(await brand.evaluate(element => getComputedStyle(element).opacity)).toBe('0.5');
    await tile.locator('[data-click="devPickReset"]').click();
    expect(await brand.evaluate(element => getComputedStyle(element).opacity)).toBe('1');
    // Picking did not follow the link: the page is still the event overview
    await expect(page.locator('#events-section')).toBeVisible();
    expect(errors).toEqual([]);
});

test('Escape cancels picking and brings the panel back', async ({ page }) => {
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    await panel.locator('#dev-tile-picker [data-click="devPick"]').click();
    await expect(panel).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(panel).toBeVisible();
    await expect(page.locator('.dev-pick-outline')).toHaveCount(0);
});
