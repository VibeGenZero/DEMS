/** Exercise the real filtered stylesheets and an already-published version 1 template. */
const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

test('both design tabs and scheme labels fit on a small phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await loginAs(page, 'admin');
    await page.goto('/#p/custom-design');
    const tabs = page.locator('.cd-tabs');
    await expect(tabs).toBeVisible();
    for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 800 });
        expect(await tabs.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
        for (const scheme of ['light', 'dark']) {
            await expect(page.locator('label[for="cd-color-' + scheme + '-accent"]')).toBeVisible();
        }
    }
    await page.locator('#cd-tab-css').click();
    await page.locator('.cd-examples summary').click();
    await page.locator('.cd-examples a').click();
    await expect(page.locator('#site-preview')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

const api = '/api/plugins/custom-design';
const editor = '/api/site/editor';
const template = { template: 'community', templateVersion: 1, font: 'body', radius: 'normal', spacing: 'wide',
    colors: { background: '#f4faf7', foreground: '#1d352e', accent: '#066544' } };
const blocks = [
    { type: 'title', id: 'welcome', visibility: 'public', settings: { text: 'Treffpunkt am See' } },
    { type: 'text', id: 'private', visibility: 'members', settings: { text: 'Nur für Mitglieder' } }
];
const published = {
    tokens: { dark: { bgCard: '#082a38', textPrimary: '#ccfafa' }, light: { bgCard: '#fff3ec', textPrimary: '#241123' } },
    corners: 'round', font: 'system',
    css: ':root { --text-primary: #964024; } [data-bs-theme="dark"] { --text-primary: #f5dc8e; } ' +
        '.minipage { border: 3px solid #16627a; } .minipage-title { letter-spacing: 3px; font-size: 23px; }'
};

async function verify(panel, dark) {
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS('background-color', dark ? 'rgb(8, 42, 56)' : 'rgb(255, 243, 236)');
    await expect(panel).toHaveCSS('color', dark ? 'rgb(245, 220, 142)' : 'rgb(150, 64, 36)');
    await expect(panel).toHaveCSS('border-top-width', '3px');
    await expect(panel).toHaveCSS('border-radius', '18px');
    await expect(panel).toHaveCSS('font-family', /Segoe UI/);
    await expect(panel.locator('.minipage-title')).toHaveCSS('letter-spacing', '3px');
    await expect(panel.locator('.minipage-title')).toHaveCSS('font-size', '23px');
    expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('published design, admin-only preview and recovery on the public, member and editing MiniPage', async ({ browser, page, baseURL }) => {
    test.setTimeout(60000);
    const guest = await browser.newPage({ baseURL, colorScheme: 'light', viewport: { width: 375, height: 844 }, isMobile: true });
    const member = await browser.newPage({ baseURL, colorScheme: 'dark', viewport: { width: 1440, height: 900 } });
    const errors = [page, guest, member].map(watchErrors);
    await loginAs(page, 'admin');
    const headers = { 'X-CSRF-TOKEN': (await (await page.request.get('/api/csrf-token')).json()).token };
    async function send(method, route, data) {
        const response = await page.request.fetch(route, { method, data, headers });
        expect(response.status()).toBe(200);
        return response.json();
    }
    const original = await send('GET', editor + '/draft');
    const live = await send('GET', editor + '/published');
    const plugin = await send('GET', api + '/');
    const restoreDesign = ({ tokens, corners, font, css }) => send('PUT', api + '/draft', { tokens, corners, font, css });
    try {
        const draft = await send('PUT', editor + '/draft', { revision: original.revision, mode: 'public', blocks, theme: template });
        await send('POST', editor + '/published', { revision: draft.revision });
        await send('PUT', api + '/draft', published);
        await send('POST', api + '/publish-css', { password: 'dev' });
        await guest.goto('/');
        const welcome = guest.locator('#login-minipage');
        await verify(welcome, false);
        await expect(welcome).not.toContainText('Nur für Mitglieder');
        await loginAs(member, 'member');
        const panel = member.locator('#member-minipage');
        await verify(panel, true);
        await expect(panel).toContainText('Nur für Mitglieder');
        await page.goto('/#website/editor');
        await page.reload();
        const preview = page.locator('#site-preview');
        await verify(preview, true);
        await page.locator('#site-design-open').click();
        const source = page.locator('#site-theme-source');
        await expect(source).toHaveValue('auto');
        await page.locator('#site-design-panel [data-field="spacing"]').selectOption('wide');
        await expect(preview).toHaveAttribute('data-spacing', 'wide');
        await verify(preview, true);
        await page.locator('#site-undo').click();
        await page.locator('#site-custom-colors').check();
        await expect(preview).toHaveCSS('background-color', 'rgb(244, 250, 247)');
        await expect(preview).toHaveCSS('border-radius', '18px');
        await expect(source).toHaveValue('auto');
        await page.locator('#site-undo').click();
        await source.selectOption('page');
        await expect(preview).toHaveCSS('background-color', 'rgb(244, 250, 247)');
        await expect(preview).toHaveCSS('font-family', /Inter/);
        await expect(preview).toHaveCSS('border-radius', '12px');
        await expect(preview).toHaveCSS('padding-top', '32px');
        await source.selectOption('app');
        await verify(preview, true);
        await page.locator('#site-undo').click();
        await expect(source).toHaveValue('page');
        await page.locator('#site-undo').click();
        await expect(page.locator('#site-save')).toBeDisabled();
        await send('PUT', api + '/draft', { css: '.minipage { background-color: #3e2257; }' });
        await page.goto('/#p/custom-design');
        await page.locator('#cd-preview-btn').click();
        await expect(page.locator('#design-preview-bar')).toBeVisible();
        await page.goto('/#website/editor');
        await expect(preview).toHaveCSS('background-color', 'rgb(62, 34, 87)');
        await guest.reload();
        await verify(welcome, false);
        await page.locator('#design-preview-bar [data-click="endDesignPreview"]').click();
        await verify(preview, true);
        await page.goto('/#p/custom-design');
        await page.locator('#cd-tab-css').click();
        await expect(page.locator('#cd-tab-css')).toBeFocused();
        const saved = page.waitForResponse(response => response.url().endsWith(api + '/draft') && response.request().method() === 'PUT');
        await page.locator('#cd-css').fill('');
        await saved;
        await expect(page.locator('#cd-status-area')).toContainText('gespeichert');
        await expect(page.locator('#design-preview-bar')).toBeHidden();
        await page.locator('#cd-preview-btn').click();
        await page.goto('/#website/editor');
        await expect(preview).toHaveCSS('background-color', 'rgb(244, 250, 247)');
        await page.locator('#design-preview-bar [data-click="endDesignPreview"]').click();
        await verify(preview, true);
        await guest.goto('/?design=standard');
        await expect(welcome).toBeVisible();
        await expect(welcome).toHaveCSS('background-color', 'rgb(255, 255, 255)');
        await expect(welcome.locator('.minipage-title')).not.toHaveCSS('letter-spacing', '3px');
        await send('POST', api + '/reset', {});
        await guest.goto('/');
        await expect(welcome).toHaveCSS('background-color', 'rgb(244, 250, 247)');
        for (const list of errors) expect(list).toEqual([]);
    } finally {
        await Promise.all([guest.close(), member.close()]);
        await send('POST', api + '/reset', {});
        if (plugin.published) {
            await restoreDesign(plugin.published);
            await send('POST', api + '/publish-css', { password: 'dev' });
        }
        if (plugin.draft) await restoreDesign(plugin.draft);
        const current = await send('GET', editor + '/draft');
        let restored;
        if (live.mode === 'classic') {
            restored = await send('DELETE', editor + '/published', { revision: current.revision });
        } else {
            const draft = await send('PUT', editor + '/draft', { ...live, revision: current.revision });
            restored = await send('POST', editor + '/published', { revision: draft.revision });
        }
        await send('PUT', editor + '/draft', { ...original, revision: restored.revision });
    }
});
