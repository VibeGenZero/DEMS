/**
 * Dev panel (docs/superpowers/specs/2026-12-16-dev-panel-design.md): the
 * mock-mode toolbox opens from its button and Ctrl+Shift+D and shows every
 * tool at once.
 */
const { test, expect } = require('@playwright/test');
const { watchErrors, loginAs, waitForDialog } = require('./helpers');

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
