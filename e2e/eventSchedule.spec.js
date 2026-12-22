const { test, expect } = require('@playwright/test');
const { loginAs, waitForDialog, watchErrors } = require('./helpers');

for (const colorScheme of ['light', 'dark']) {
    test(`calendar ranges and non-blocking booking warning in ${colorScheme}`, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        if (isMobile) await page.setViewportSize({ width: 375, height: 812 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await loginAs(page, 'member');
        await page.locator('#view-calendar-btn').click();
        const calendar = page.locator('#events-calendar');
        for (const mode of ['week', 'day', 'agenda', 'month']) {
            const button = calendar.locator('[data-mode="' + mode + '"]');
            await button.focus();
            await page.keyboard.press('Enter');
            await expect(button).toHaveAttribute('aria-pressed', 'true');
            await expect(button).toBeFocused();
            await calendar.locator('[data-delta="1"]').click();
            await calendar.locator('[data-delta="-1"]').click();
            await calendar.locator('[data-click="calendarToday"]').click();
            expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBeTruthy();
        }
        await calendar.locator('[data-mode="agenda"]').click();
        await calendar.locator('a[href="#event/dev-event-open"]').click();
        const register = page.locator('#register-btn');
        await expect(register).toBeVisible();
        let joins = 0;
        await page.route('**/api/events/dev-event-open/conflicts', route => route.fulfill({ json: { conflicts: [{ title: 'Probe' }] } }));
        await page.route('**/api/events/dev-event-open/register', route => {
            joins++;
            return route.fulfill({ json: { status: 'accepted', message: 'Angemeldet' } });
        });
        await register.click();
        const dialog = await waitForDialog(page, '#confirmModal');
        await expect(dialog).toContainText('Probe');
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        expect(joins).toBe(0);
        await register.click();
        await waitForDialog(page, '#confirmModal');
        await page.locator('#confirm-modal-ok').click();
        await expect.poll(() => joins).toBe(1);
        expect(errors).toEqual([]);
    });
}
