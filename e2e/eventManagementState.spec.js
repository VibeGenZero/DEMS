const { test, expect } = require('@playwright/test');
const { loginAs, navigate, watchErrors } = require('./helpers');

async function write(api, method, url, data) {
    const { token } = await (await api.get('/api/csrf-token')).json();
    const res = await api.fetch(url, { method, headers: { 'X-CSRF-TOKEN': token }, data });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
}

test('date-specific editing can be granted and revoked while the editor is open', async ({ browser, baseURL, page }) => {
    const errors = watchErrors(page);
    const visitor = await browser.newContext({ baseURL });
    const other = await visitor.newPage();
    const warnings = watchErrors(other);
    await loginAs(page, 'admin');
    const { id } = await write(page.request, 'POST', '/api/admin/events', {
        title: 'Privater Probetermin', status: 'draft', startDate: '2098-02-02T18:00:00Z'
    });
    try {
        await page.evaluate(id => { location.hash = '#event-management/' + id; }, id);
        await page.locator('#managed-add').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('[name=organizer]')).toBeFocused();
        await page.locator('[name=organizer]').fill('200000000000000003');
        await page.locator('[name=organizer-edit]').check();
        await page.locator('#managed-save-grants').click();
        await expect(page.locator('#managed-message')).toContainText('gespeichert');
        await loginAs(other, 'member');
        await navigate(other, 'events');
        await other.locator('#events-manage').click();
        await other.locator('a[href="#event-management/' + id + '"]').click();
        await expect(other.locator('#managed-title')).toHaveValue('Privater Probetermin');
        await expect(other.locator('#managed-status, #managed-grants')).toHaveCount(0);
        for (const width of [375, 1440]) {
            for (const colorScheme of ['light', 'dark']) {
                await other.setViewportSize({ width, height: 900 });
                await other.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                expect(await other.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
            }
        }
        await other.locator('#managed-title').fill('Neuer Titel');
        await page.locator('[data-click=removeEventOrganizer]').click();
        await page.locator('#managed-save-grants').click();
        await expect(page.locator('#managed-message')).toContainText('gespeichert');
        await other.locator('#managed-save').click();
        await expect(other.locator('#event-management-content')).toContainText('Keine Berechtigung');
        await expect(other.locator('#managed-title')).toHaveCount(0);
        expect([...errors, ...warnings]).toEqual([]);
    } finally {
        await visitor.close();
        await write(page.request, 'DELETE', '/api/admin/events/' + id);
    }
});
