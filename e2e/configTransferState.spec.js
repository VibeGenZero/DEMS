const { test, expect } = require('@playwright/test');
const { loginAs, navigate, waitForDialog, watchErrors } = require('./helpers');

test('an operator can review, retry a stale file, and revert a configuration transfer', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'admin');
    await navigate(page, 'system');
    await page.locator('#system-data-card a[href="#management/import"]').click();
    const url = '/api/admin/system/transfer';
    const get = async () => (await page.request.get(url)).json();
    const initial = await get();
    const headers = { 'X-CSRF-TOKEN': (await (await page.request.get('/api/csrf-token')).json()).token };
    const save = async name => {
        const res = await page.request.put('/api/admin/system/settings', {
            headers, data: { password: 'dev', values: { SERVER_NAME: name } }
        });
        expect(res.ok()).toBe(true);
    };
    const select = data => page.locator('#transfer-file').setInputFiles({
        name: 'team.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data))
    });
    async function confirm() {
        await page.locator('#transfer-submit').focus();
        await page.keyboard.press('Enter');
        await waitForDialog(page, '#passwordModal');
        await page.locator('#password-modal-input').fill('dev');
        await page.locator('#password-modal-ok').click();
    }
    const result = page.locator('#transfer-result');
    try {
        const download = page.waitForEvent('download');
        await page.locator('#management-content [download]').click();
        expect((await download).suggestedFilename()).toBe('dems-einstellungen.json');
        await select(initial);
        await expect(result).toContainText('Keine Änderungen');
        await select({ ...initial, version: 123 });
        await expect(result).toContainText('nicht unterstützt');
        await expect(page.locator('#transfer-submit')).toBeHidden();
        await select({ ...initial, values: { SERVER_NAME: 'Sport <Team> 4' } });
        await expect(result).toContainText('Sport <Team> 4');
        for (const width of [375, 1440]) {
            for (const colorScheme of ['light', 'dark']) {
                await page.setViewportSize({ width, height: 900 });
                await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            }
        }
        await save('Anderes Team');
        await confirm();
        await expect(result).toContainText('nicht mehr aktuell');
        expect((await get()).values.SERVER_NAME).toBe('Anderes Team');
        await page.locator('#transfer-repeat').click();
        await expect(result).toContainText('Anderes Team');
        await confirm();
        await expect(result).toContainText('Einstellungen übernommen.');
        expect((await get()).values.SERVER_NAME).toBe('Sport <Team> 4');
        expect(errors).toEqual([]);
    } finally {
        await save(initial.values.SERVER_NAME);
    }
});
