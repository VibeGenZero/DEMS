const { test, expect } = require('@playwright/test');
const { loginAs, waitForDialog, watchErrors } = require('./helpers');

// Route the participants response through Playwright so the test controls when the link appears.
test.use({ serviceWorkers: 'block' });

for (const colorScheme of ['light', 'dark']) {
    test(`event sections, sharing and separate actions in ${colorScheme}`, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        if (isMobile) await page.setViewportSize({ width: 375, height: 812 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'share', { value: async data => { window.sent = data; } });
            Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
        });
        await loginAs(page, 'member');
        // The register action can be ready before the independently fetched sections.
        const participants = Promise.withResolvers();
        await page.route('**/api/events/dev-event-open/participants', async route => {
            await participants.promise;
            await route.continue();
        });
        await page.evaluate(() => { location.hash = '#event/dev-event-open'; });
        const button = page.locator('#register-btn');
        await expect(button).toBeVisible();
        await expect(page.locator('#detail-bookmark')).toBeVisible();
        if (isMobile) {
            const a = await button.boundingBox();
            const b = await page.locator('#assistant-toggle').boundingBox();
            const nav = await page.locator('#mobile-navigation').boundingBox();
            const facts = await page.locator('#sidebar-capacity-panel').boundingBox();
            const bar = await page.locator('#sidebar-action-area').boundingBox();
            expect(facts.y + facts.height).toBeLessThanOrEqual(bar.y);
            expect(a.x + a.width).toBeLessThan(b.x);
            expect(b.y + b.height).toBeLessThanOrEqual(nav.y);
        }
        for (const id of ['detail-info', 'detail-participants-section', 'comments-section']) {
            const jump = page.locator('[data-target="' + id + '"]');
            if (id === 'detail-participants-section') {
                await expect(jump).toBeHidden();
                participants.resolve();
            }
            await expect(jump).toBeVisible();
            await jump.focus();
            await page.keyboard.press('Enter');
            await expect(page.locator('#' + id)).toBeFocused();
        }
        const jumps = page.locator('.detail-area-links');
        await expect(jumps).toHaveCSS('border-style', 'solid');
        await expect(jumps.locator('button:visible')).toHaveCount(3);
        expect(await jumps.evaluate(bar => new Set([...bar.querySelectorAll('button')].map(button => button.offsetTop)).size)).toBe(1);
        await page.locator('#event-share-open').click();
        const dialog = await waitForDialog(page, '#eventShareModal');
        const url = await page.locator('#event-share-url').inputValue();
        expect(new URL(url).hash).toBe('#event/dev-event-open');
        await expect.poll(() => page.locator('#event-share-qr').evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
        await page.locator('#event-share-copy').click();
        expect(await page.evaluate(() => window.copied)).toBe(url);
        await page.locator('#event-share-native').click();
        expect(await page.evaluate(() => window.sent)).toEqual({ url });
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(page.locator('#event-share-open')).toBeFocused();
        expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBeTruthy();
        expect(errors).toEqual([]);
    });
}
