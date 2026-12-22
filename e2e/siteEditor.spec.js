const { test, expect } = require('@playwright/test');
const { loginAs, openMenu, closeMenu, watchErrors } = require('./helpers');

for (const colorScheme of ['light', 'dark']) {
    test(`website editing, preview sizes, undo and unsaved content in ${colorScheme}`, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        if (isMobile) await page.setViewportSize({ width: 375, height: 844 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await loginAs(page, 'admin');
        await openMenu(page, 'more');
        await page.locator('#nav-website a').click();
        await closeMenu(page);
        await expect(page.locator('#site-workspace')).toBeVisible();
        const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await fits();
        await page.locator('#site-mode').selectOption('public');
        await page.locator('#site-add').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#site-field')).toBeFocused();
        await page.locator('#site-field').fill('Spieleabend');
        await page.locator('[data-click="siteCopy"]').click();
        await page.locator('#site-field').fill('Zweiter Titel');
        const headings = page.locator('#site-preview h2');
        await expect(headings).toHaveText(['Spieleabend', 'Zweiter Titel']);
        await page.locator('[data-click="siteUp"]').click();
        await expect(headings).toHaveText(['Zweiter Titel', 'Spieleabend']);
        await page.locator('#site-undo').click();
        await expect(headings).toHaveText(['Spieleabend', 'Zweiter Titel']);
        await page.locator('#site-redo').click();
        await expect(headings).toHaveText(['Zweiter Titel', 'Spieleabend']);
        if (!isMobile) {
            const rows = page.locator('#site-blocks li');
            await rows.first().dragTo(rows.last());
            await expect(headings).toHaveText(['Spieleabend', 'Zweiter Titel']);
        }
        await page.locator('#site-visibility').selectOption('hidden');
        await expect(headings).toHaveText(['Spieleabend']);
        await page.locator('#site-expand').click();
        for (const [width, pixels] of [['phone', 375], ['tablet', 768], ['desktop', 1200]]) {
            await page.locator('[data-width="' + width + '"][data-click="siteWidth"]').click();
            await expect(page.locator('#site-preview')).toHaveAttribute('data-width', width);
            await expect.poll(() => page.locator('#site-preview').evaluate(node => node.offsetWidth)).toBe(pixels);
            await fits();
        }
        await page.locator('[data-width="desktop"][data-click="siteWidth"]').click();
        await expect(page.locator('#site-preview')).toHaveAttribute('data-width', 'auto');
        await page.locator('#site-expand').click();
        await page.locator('#site-media-open').click();
        await expect(page.locator('#site-media-panel')).toBeVisible();
        await expect(page.locator('#site-media-search')).toBeFocused();
        await page.locator('#site-media-visibility').selectOption('public');
        await fits();
        await page.locator('[data-click="closeSiteMedia"]').click();
        await expect(page.locator('#site-media-open')).toBeFocused();
        await page.locator('#site-media-open').click();
        await expect(page.locator('#site-media-visibility')).toHaveValue('private');
        await page.locator('[data-click="closeSiteMedia"]').click();
        await page.evaluate(() => { location.hash = '#events'; });
        await expect(page.locator('#confirmModal')).toBeVisible();
        await page.locator('#confirmModal [data-bs-dismiss="modal"]').last().click();
        await expect(page).toHaveURL(/#website\/editor$/);
        await expect(headings).toHaveText(['Spieleabend']);
        expect(errors).toEqual([]);
    });
}
