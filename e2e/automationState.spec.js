const { test, expect } = require('@playwright/test');
const { loginAs, waitForDialog, watchErrors } = require('./helpers');

test('automation editor checks all examples, guards unsaved work, validates roles and confirms activation', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'admin');
    await page.evaluate(() => { location.hash = '#management/rules'; });
    const target = page.locator('#automation-rules');
    const template = i => target.locator('[data-click="openRuleTemplate"]').nth(i);
    const field = name => target.locator('[data-field="' + name + '"]');
    const run = target.locator('[data-click="testAutomation"]');
    const title = field('title');
    const save = target.locator('[data-click="saveAutomation"]');
    for (let i = 0; i < 3; i++) {
        await template(i).focus();
        await page.keyboard.press('Enter');
        await expect(title).toBeFocused();
        await title.fill('Testablauf ' + i);
        await run.click();
        await expect(target.locator('#rule-plan')).toContainText('Erfüllt');
        for (const width of [375, 1440]) {
            for (const colorScheme of ['light', 'dark']) {
                await page.setViewportSize({ width, height: 900 });
                await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
            }
        }
        if (i === 1) {
            await field('actions.0.roleId').selectOption('');
            await save.click();
            await expect(field('actions.0.roleId')).toHaveAttribute('aria-invalid', 'true');
            await expect(title).toHaveValue('Testablauf 1');
        }
        await page.evaluate(() => { location.hash = '#management'; });
        const dialog = await waitForDialog(page, '#confirmModal');
        await dialog.locator('#confirm-modal-ok').click();
        await expect(target).toHaveCount(0);
        await page.evaluate(() => { location.hash = '#management/rules'; });
    }
    await template(0).click();
    await title.fill('Bestätigungsprobe');
    await save.click();
    const row = target.locator('article').filter({ hasText: 'Bestätigungsprobe' });
    await row.getByRole('button', { name: 'Aktivieren' }).click();
    await waitForDialog(page, '#confirmModal');
    await page.locator('#confirm-modal-ok').click();
    await row.getByRole('button', { name: 'Pausieren' }).click();
    await expect(row).toContainText('Pausiert');
    await row.getByRole('button', { name: 'Löschen' }).click();
    await waitForDialog(page, '#confirmModal');
    await page.locator('#confirm-modal-ok').click();
    await expect(row).toHaveCount(0);
    expect(errors).toEqual([]);
});
