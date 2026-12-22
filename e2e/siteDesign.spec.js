const { test, expect } = require('@playwright/test');
const { loginAs, openMenu, closeMenu, waitForDialog, watchErrors } = require('./helpers');

for (const colorScheme of ['light','dark']) {
    test('compare, copy, edit and undo a website template in ' + colorScheme, async ({ page, isMobile }) => {
        if (isMobile) await page.setViewportSize({ width: 375, height: 844 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        const errors = watchErrors(page);
        await loginAs(page, 'admin');
        await openMenu(page, 'more');
        await page.locator('#nav-website a').click();
        await closeMenu(page);
        await page.locator('#site-design-open').click();
        const choices = page.locator('#site-template');
        await expect(choices.locator('option')).toHaveCount(6);
        await choices.selectOption('community');
        await expect(page.locator('#site-comparison')).toContainText('Community-Beiträge');
        await expect(page.locator('#site-save')).toBeDisabled();
        await page.locator('[data-click="siteApplyTemplate"]').focus();
        await page.keyboard.press('Enter');
        await waitForDialog(page, '#confirmModal');
        await page.locator('#confirm-modal-ok').click();
        await expect(page.locator('#site-preview')).toContainText('Unsere Community');
        await expect(page.locator('#site-preview')).toHaveCSS('background-color', 'rgb(244, 250, 247)');
        const picker = page.locator('#site-design-panel input[data-field="accent"]');
        const code = page.locator('#site-color-accent');
        await expect(code).toHaveText('#066544');
        await picker.fill('#114b38');
        await expect(code).toHaveText('#114B38');
        await expect(picker).toHaveAccessibleName('Akzentfarbe');
        const samples = page.locator('.site-color-sample > span');
        await expect(samples).toHaveCount(3);
        expect(await samples.evaluateAll(values => values.map(value => {
            const text = document.createRange();
            text.selectNodeContents(value);
            return text.getClientRects().length;
        }))).toEqual([1, 1, 1]);
        await page.locator('#site-undo').click();
        await expect(code).toHaveText('#066544');
        await page.locator('[data-field="font"]').selectOption('display');
        await expect(page.locator('#site-preview')).toHaveAttribute('data-font', 'display');
        await page.locator('#site-undo').click();
        await expect(page.locator('#site-preview')).toHaveAttribute('data-font', 'body');
        await page.locator('#site-undo').click();
        await expect(page.locator('#site-save')).toBeDisabled();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(errors).toEqual([]);
    });
}

test('a designer edits only theme settings in a sample preview', async ({ page }) => {
    const errors = watchErrors(page);
    const calls = [];
    await page.route('**/auth/me', async route => {
        const response = await route.fetch();
        const data = await response.json();
        await route.fulfill({ json: { ...data, isAdmin: false, permissions: ['site.design'] } });
    });
    await page.route('**/api/site/design', async route => {
        const method = route.request().method();
        const body = method === 'PUT' ? route.request().postDataJSON() : undefined;
        calls.push({ method, body });
        await route.fulfill({ json: { revision: method === 'PUT' ? 3 : 2, theme: body?.theme || {}, assets: [] } });
    });
    await loginAs(page, 'member');
    await openMenu(page, 'more');
    await page.locator('#nav-website a').click();
    await closeMenu(page);
    await expect(page.locator('#site-preview')).toContainText('Beispiel für einen Titel');
    for (const id of ['publish','blocks','properties','mode','media-open','history-open']) {
        await expect(page.locator('#site-' + id)).toBeHidden();
    }
    await page.locator('[data-field="font"]').selectOption('display');
    await page.locator('#site-save').click();
    await expect(page.locator('#site-status')).toContainText('Entwurf 3');
    expect(calls.at(-1)).toEqual({ method:'PUT', body:{ revision:2, theme:{ font:'display' } } });
    expect(errors).toEqual([]);
});
