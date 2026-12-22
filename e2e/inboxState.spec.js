const { test, expect } = require('@playwright/test');
const { loginAs, waitForDialog, watchErrors } = require('./helpers');

async function send(client, method, url, data) {
    const { token } = await (await client.get('/api/csrf-token')).json();
    const response = await client.fetch(url, { method, headers: { 'X-CSRF-TOKEN': token }, data });
    expect(response.ok()).toBe(true);
    return response.json();
}

test('a reply rings once, stays read across reloads and explains a removed destination', async ({ page, browser, baseURL }) => {
    const errors = watchErrors(page);
    const admin = await browser.newContext({ baseURL });
    await admin.request.get('/auth/dev-login/admin');
    await loginAs(page, 'member');
    const comments = '/api/events/dev-event-open/comments';
    const parent = await send(page.request, 'POST', comments, { text: 'Wann treffen wir uns?' });
    let reply;
    try {
        reply = await send(admin.request, 'POST', comments, { text: 'Um sieben.', replyTo: parent.id });
        await page.reload();
        const bell = page.locator('#nav-inbox');
        await expect(page.locator('#inbox-count')).toBeVisible();
        await bell.press('Enter');
        await expect(page.locator('#inbox-title')).toBeFocused();
        await page.locator('#inbox-filter').selectOption('comment');
        const row = page.locator('.inbox-row', { hasText: 'hat auf deinen Kommentar geantwortet.' }).first();
        await expect(row).toContainText('Ungelesen');
        const id = await row.locator('.inbox-target').getAttribute('data-notice');
        await row.getByRole('button', { name: 'Als gelesen markieren' }).press('Enter');
        await expect(row).not.toContainText('Ungelesen');
        await page.setViewportSize({ width: 375, height: 812 });
        await page.emulateMedia({ colorScheme: 'light' });
        await page.reload();
        const target = page.locator(`.inbox-target[data-notice="${id}"]`);
        await expect(target).toBeVisible();
        await expect(target.locator('xpath=ancestor::li')).not.toContainText('Ungelesen');
        await send(admin.request, 'DELETE', comments + '/' + reply.id);
        reply = null;
        await target.click();
        await expect(page.locator('.toast').filter({ hasText: 'nicht mehr verfügbar' })).toBeVisible();
        await expect(page).toHaveURL(/#inbox$/);
        await page.locator(`[data-click="deleteInboxItem"][data-notice="${id}"]`).click();
        const dialog = await waitForDialog(page, '#confirmModal');
        await dialog.getByRole('button', { name: 'Löschen', exact: true }).click();
        await expect(target).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
        expect(errors).toEqual([]);
    } finally {
        if (reply) await send(admin.request, 'DELETE', comments + '/' + reply.id);
        await send(page.request, 'DELETE', comments + '/' + parent.id);
        await admin.close();
    }
});
