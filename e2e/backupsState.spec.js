const { test, expect } = require('@playwright/test');
const { loginAs, navigate, waitForDialog, watchErrors } = require('./helpers');

test('local verification needs no live swap, and selecting a restore without maintenance is refused', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'admin');
    await navigate(page, 'system');
    await page.locator('#system-data-card a[href="#management/backup"]').click();
    const view = page.locator('#backup-view');
    await expect(view).toContainText('Zeitplan und Aufbewahrung');
    await view.getByRole('button', { name: 'Jetzt sichern' }).focus();
    await page.keyboard.press('Enter');
    const password = async () => {
        await waitForDialog(page, '#passwordModal');
        await page.locator('#password-modal-input').fill('dev');
        await page.locator('#password-modal-ok').click();
    };
    await password();
    await view.locator('[data-click=verifyBackup]').first().click();
    await expect(view.locator('#backup-check')).toContainText('Erfolgreich');
    for (const width of [375, 1440]) {
        for (const colorScheme of ['light', 'dark']) {
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        }
    }
    await view.locator('[data-click=prepareBackup]').click();
    await waitForDialog(page, '#confirmModal');
    await page.locator('#confirm-modal-ok').click();
    await password();
    await expect(page.locator('#backup-progress')).toContainText('Wartungsmodus');
    await page.locator('#management-back').click();
    await expect(page).toHaveURL(/#management\/system$/);
    expect(errors).toEqual([]);
});
