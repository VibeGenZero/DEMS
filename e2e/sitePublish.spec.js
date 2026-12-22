/** Uses the real editor, media storage and a second anonymous browser after the parallel tests. */
const { test, expect } = require('@playwright/test');
const sharp = require('sharp');
const { loginAs, watchErrors, waitForDialog, openMenu } = require('./helpers');

test('only publication exposes a public draft, restoring history leaves the live revision alone', async ({ page, browser, baseURL }) => {
    const errors = watchErrors(page);
    const guest = await browser.newPage({ baseURL });
    const asset = await sharp({ create: { width: 450, height: 150, channels: 3, background: '#528' } }).png().toBuffer();
    const confirm = async () => {
        await waitForDialog(page, '#confirmModal');
        await page.locator('#confirm-modal-ok').click();
        await expect(page.locator('#confirmModal')).toBeHidden();
    };
    try {
        await loginAs(page, 'admin');
        const history = await (await page.request.get('/api/site/editor/history')).json();
        await openMenu(page, 'more');
        await page.locator('#nav-website a').click();
        await page.locator('#site-mode').selectOption('public');
        await page.locator('#site-add').click();
        await page.locator('#site-field').fill('Willkommen in der Community');
        await page.locator('#site-media-open').click();
        await page.locator('#site-media-file').setInputFiles({ name: 'team.png', mimeType: 'image/png', buffer: asset });
        await page.locator('#site-media-alt').fill('Logo des Teams');
        await page.locator('#site-media-visibility').selectOption('public');
        await page.locator('[data-click="uploadSiteMedia"]').click();
        await expect(page.locator('.site-asset img')).toHaveAttribute('alt', 'Logo des Teams');
        await page.locator('#site-media-search').fill('kein Treffer');
        await expect(page.locator('.site-asset')).toHaveCount(0);
        await page.locator('#site-media-search').fill('Logo');
        await page.locator('[data-click="chooseSiteMedia"]').click();
        await expect(page.locator('#site-preview img')).toHaveJSProperty('naturalWidth', 450);
        await page.locator('#site-save').click();
        await expect(page.locator('#site-publish')).toBeEnabled();
        await guest.goto('/');
        await expect(guest.locator('#login-section')).toBeVisible();
        await expect(guest.locator('#login-minipage')).toBeHidden();
        await page.locator('#site-publish').click();
        await confirm();
        await expect(page.locator('#site-status')).toContainText('Live: Öffentlich');
        await guest.reload();
        await expect(guest.locator('#login-minipage')).toContainText('Willkommen in der Community');
        await expect(guest.locator('#login-minipage img')).toHaveJSProperty('naturalWidth', 450);
        await page.locator('#site-blocks button').first().click();
        await page.locator('#site-field').fill('Neuer Titel');
        await page.locator('#site-save').click();
        await expect(page.locator('#site-publish')).toBeEnabled();
        await page.locator('#site-publish').click();
        await confirm();
        await page.locator('#site-history-open').click();
        const actions = page.locator('[data-click="siteRestore"]');
        await expect(actions).toHaveCount(history.length + 2);
        // History is newest first. Other workflows may already have published a revision.
        await actions.nth(1).click();
        await confirm();
        await expect(page.locator('#site-preview')).toContainText('Willkommen in der Community');
        await guest.reload();
        await expect(guest.locator('#login-minipage')).toContainText('Neuer Titel');
        await page.locator('#site-withdraw').click();
        await confirm();
        await expect(page.locator('#site-status')).toContainText('Live: Klassisch');
        await guest.reload();
        await expect(guest.locator('#login-section')).toBeVisible();
        await expect(guest.locator('#login-minipage')).toBeHidden();
        expect(errors).toEqual([]);
    } finally {
        await guest.close();
    }
});
