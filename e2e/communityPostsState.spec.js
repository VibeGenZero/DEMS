const { test, expect } = require('@playwright/test');
const { loginAs, navigate, watchErrors } = require('./helpers');

for (const width of [375, 1440]) {
    for (const colorScheme of ['light', 'dark']) {
        test(`community editor, conflict, reader and withdrawal at ${width} in ${colorScheme}`, async ({ page }) => {
            const errors = watchErrors(page);
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
            await loginAs(page, 'admin');
            await navigate(page, 'profile');
            await page.locator('#profile-section a[href="#community"]').click();
            await page.locator('#community-feed a[href="#community/editor"]').click();
            await page.locator('#post-new').focus();
            await page.keyboard.press('Enter');
            const title = page.locator('#post-title');
            const markdown = page.locator('#post-markdown');
            await expect(title).toBeFocused();
            await title.fill(`Treffen ${width} ${colorScheme}`);
            await page.locator('#post-category').fill('Club');
            await markdown.fill('**Treffpunkt** <script>alert(1)</script>');
            await page.locator('#post-summary').fill('Wir treffen uns.');
            await page.locator('#post-requiresConfirmation').check();
            await page.locator('#post-preview-action').click();
            const preview = page.locator('#post-preview');
            await expect(preview).toBeFocused();
            await expect(preview.locator('strong')).toContainText('Treffpunkt');
            await expect(preview.locator('script')).toHaveCount(0);
            await page.locator('#post-save').click();
            const latest = page.locator('#post-list [data-click="editCommunityPost"]').first();
            await expect(latest).toContainText('Entwurf');
            await latest.click();
            await page.locator('#post-status').selectOption('scheduled');
            await expect(page.locator('#post-time')).toBeVisible();
            await page.locator('#post-status').selectOption('published');
            await markdown.fill('Aktuelle Informationen');
            await page.route('**/api/community/editor/*', route =>
                route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), version: 0 }) }), { times: 1 });
            await page.locator('#post-save').click();
            await expect(page.locator('#post-error')).toContainText('neue Version');
            await expect(markdown).toHaveValue('Aktuelle Informationen');
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
            await page.locator('#post-save').click();
            await expect(latest).toContainText('Veröffentlicht');
            await page.locator('#community-feed a[href="#community"]').first().click();
            await page.locator('#post-filter').selectOption('Club');
            const read = page.locator('#community-feed article a').first();
            await read.click();
            const confirm = page.locator('#post-confirm');
            await expect(confirm).toBeEnabled();
            await confirm.focus();
            await page.keyboard.press('Enter');
            await expect(confirm).toBeDisabled();
            await page.locator('#post-like').click();
            await expect(page.locator('#post-like')).toHaveAttribute('aria-pressed', 'true');
            await page.locator('#post-comment').fill('Bis dann!');
            await page.locator('#post-send').click();
            await expect(page.locator('#post-comments')).toContainText('Bis dann!');
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
            await page.locator('#community-feed a[href="#community/editor"]').click();
            await latest.click();
            await page.locator('#post-withdraw').click();
            await expect(latest).toContainText('Zurückgezogen');
            expect(errors).toEqual([]);
        });
    }
}
