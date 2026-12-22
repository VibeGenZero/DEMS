const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

test('saving an event, removing it and clearing recent events work across views', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    await page.evaluate(() => { location.hash = '#event/dev-event-open'; });
    const save = page.locator('#detail-bookmark');
    await expect(save).toHaveAttribute('aria-pressed', 'false');
    await save.focus();
    await page.keyboard.press('Enter');
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#detail-similar')).toContainText('Ähnliche Events');
    await page.locator('#detail-library').click();
    for (const width of [375, 1440]) {
        for (const colorScheme of ['light', 'dark']) {
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
            await expect(page.locator('#library-favorites a[href="#event/dev-event-open"]')).toBeVisible();
            expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
        }
    }
    await page.locator('#library-favorites button[data-event-id="dev-event-open"]').click();
    await expect(page.locator('#library-favorites a[href="#event/dev-event-open"]')).toHaveCount(0);
    await page.locator('#library-recent a[href="#event/dev-event-open"]').click();
    await expect(save).toHaveAttribute('aria-pressed', 'false');
    await page.locator('#detail-library').click();
    await page.locator('[data-click=clearEventHistory]').click();
    await expect(page.locator('#library-recent a')).toHaveCount(0);
    await expect(page.locator('#library-recent')).toContainText('Verlauf ist leer');
    expect(errors).toEqual([]);
});
