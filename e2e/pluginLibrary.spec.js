/** Keep uploads disabled on the shared server. The real swap and grants are covered by adminPluginsRouter. */
const { test, expect } = require('@playwright/test');
const { loginAs, waitForDialog, watchErrors } = require('./helpers');
const { writeZip } = require('../plugin-sdk/zip');

test('plugin library search, status and keyboard update review', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    await page.setViewportSize(isMobile ? { width: 375, height: 812 } : { width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: isMobile ? 'light' : 'dark', reducedMotion: 'reduce' });
    const id = 'kartenquiz';
    const old = { id, name: 'Kartenquiz', sdk: 1, version: '1.0.0', compatibility: 'supported',
        status: 'off', statusText: 'Aus', official: false, settings: [{ type: 'text', label: 'Titel', key: 'title' }] };
    const manifest = { id, name: old.name, sdk: 1.4, version: '2.0.0', permissions: ['network'], server: 'server.js' };
    const buffer = writeZip([{ name: 'plugin.json', data: Buffer.from(JSON.stringify(manifest)) },
        { name: 'server.js', data: Buffer.from('module.exports = { register() {} };') }]);
    let installed = false;
    await page.route('**/api/admin/plugins', async route => {
        const result = await (await route.fetch()).json();
        result.plugins.push(installed ? { ...old, ...manifest, permissions: [{ key: 'network', label: 'Internet' }] } : old);
        await route.fulfill({ json: { ...result, uploadEnabled: true } });
    });
    await page.route('**/api/admin/plugins/upload/check', route => {
        const headers = route.request().headers();
        expect(headers['x-plugin-id']).toBe(id);
        expect(headers['x-plugin-file']).toBe('kartenquiz-2.0.0.dems');
        expect(route.request().postDataBuffer().equals(buffer)).toBe(true);
        return route.fulfill({ json: { uploadId: 'test-upload', report: { ok: true, manifest, fileCount: 2,
            replaces: { version: old.version }, diff: { previousSdk: 1, added: [{ key: 'network', label: 'Internet' }],
                removed: [], required: [], optional: [] } } } });
    });
    await page.route('**/api/admin/plugins/upload/install', route => {
        expect(route.request().postDataJSON()).toEqual({ uploadId: 'test-upload', replace: true, approved: ['network'], password: 'dev' });
        installed = true;
        return route.fulfill({ json: { plugin: manifest } });
    });
    await loginAs(page, 'admin');
    await page.goto('/#system/plugins');
    const search = page.locator('#plugin-search');
    const field = page.locator('#plugin-kartenquiz-setting-title');
    await field.fill('Titelentwurf');
    await search.fill('KARTENQUIZ');
    await page.locator('#plugin-filter').selectOption('on');
    await expect(page.locator('#plugin-count')).toContainText('Keine passenden Plugins');
    await page.locator('#plugin-filter').selectOption('inactive');
    await expect(field).toHaveValue('Titelentwurf');
    const visible = page.locator('.plugin-card:visible');
    await expect(visible).toHaveCount(1);
    await expect(visible).toContainText('SDK 1 kompatibel');
    await visible.getByRole('button', { name: 'Update prüfen' }).press('Enter');
    await waitForDialog(page, '#pluginUploadModal');
    const file = page.locator('#plugin-upload-file');
    await expect(file).toBeFocused();
    await file.setInputFiles({ name: 'kartenquiz-2.0.0.dems', mimeType: 'application/octet-stream', buffer });
    await expect(page.locator('#plugin-upload-report')).toContainText('Neue Berechtigungen · Internet');
    await page.locator('#plugin-upload-password').fill('dev');
    const confirm = page.locator('#plugin-upload-confirm');
    await expect(confirm).toBeDisabled();
    await page.locator('#plugin-upload-approval').press('Space');
    await expect(confirm).toBeEnabled();
    expect(await page.locator('#pluginUploadModal .modal-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await confirm.press('Enter');
    await expect(page.locator('#pluginUploadModal')).toBeHidden();
    await expect(visible).toContainText('Version 2.0.0');
    await expect(visible.getByRole('switch')).not.toBeChecked();
    await expect(search).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});
