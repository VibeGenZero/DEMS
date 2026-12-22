const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

test('community assistant needs opt-in and answers with keyboard-accessible sources, links and fallback', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'admin');
    const go = route => page.evaluate(hash => { location.hash = hash; }, route);
    await go('#system/ai');
    const enabled = page.locator('#ai-communityAssistant');
    const save = page.locator('#ai-save-settings');
    await expect(save).toBeEnabled();
    await expect(enabled).not.toBeChecked();
    const update = async value => {
        await enabled.setChecked(value);
        const response = page.waitForResponse(r => r.url().endsWith('/api/admin/ai/settings') && r.request().method() === 'PUT');
        await save.click();
        expect((await response).ok()).toBe(true);
    };
    await update(true);
    try {
        await go('#home');
        const panel = page.locator('#community-assistant');
        const input = panel.getByLabel('Deine Frage');
        await panel.locator('summary').focus();
        await page.keyboard.press('Enter');
        await panel.getByRole('button', { name: 'Events' }).click();
        await expect(input).toBeFocused();
        await input.press('Enter');
        await expect(panel.locator('a[href^="#event/"]').first()).toBeVisible();
        await expect(input).toBeFocused();
        for (const width of [375, 1440]) {
            for (const colorScheme of ['light', 'dark']) {
                await page.setViewportSize({ width, height: 900 });
                await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            }
        }
        await page.route('**/api/user/ask', route => route.fulfill({ status: 503, json: { error: 'Zeitüberschreitung.' } }));
        await panel.getByRole('button', { name: 'Regeln' }).click();
        await input.press('Enter');
        await expect(panel).toContainText('Zeitüberschreitung.');
        await expect(panel.getByRole('link', { name: 'Events suchen' })).toBeVisible();
        await expect(panel.getByRole('link', { name: 'Meine Termine' })).toBeVisible();
        await go('#profile');
        await expect(panel).toHaveCount(0);
        await go('#home');
        await expect(panel).toHaveCount(1);
        await expect(panel).not.toContainText('Zeitüberschreitung.');
    } finally {
        await go('#system/ai');
        await expect(enabled).toBeChecked();
        await update(false);
    }
    await go('#home');
    await expect(page.locator('#home-content .home-panels')).toBeVisible();
    await expect(page.locator('#community-assistant')).toHaveCount(0);
    expect(errors).toEqual([]);
});
