/** Use the checked-in sample client with an isolated plugin list. Server gates are exercised in devServer.test.js. */
const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { loginAs, navigate, watchErrors } = require('./helpers');

const id = 'surface-demo';
const widget = { key: 'plugin:surface-demo:welcome', id: 'welcome', pluginId: id, title: 'Idee für heute' };

test('sample plugin cards, menu target and deactivation work in both layouts', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    if (isMobile) await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: isMobile ? 'light' : 'dark', reducedMotion: 'reduce' });
    await page.route('**/api/plugins', route => route.fulfill({ json: [{
        id, name: 'Spielideen', permissions: ['ui:extend'], client: '/plugins/surface-demo/client.js',
        navigation: { pluginId: id, title: 'Spielideen', icon: 'bi-dice-4', access: 'member' }
    }] }));
    await page.route('**/plugins/surface-demo/client.js', route => route.fulfill({
        path: path.join(__dirname, '../examples/surface-demo/client.js'), contentType: 'text/javascript'
    }));
    for (const kind of ['dashboard', 'profile']) {
        await page.route('**/api/user/' + kind, async route => {
            const response = await route.fetch();
            const data = await response.json();
            data.extensions = {
                widgets: [widget], widgetOrder: [widget.key, 'week'], hiddenWidgets: [],
                items: [{ ...widget, title: kind === 'profile' ? 'Spielertipp' : widget.title, text: '<img src=x>', items: ['Quizrunde'] }]
            };
            await route.fulfill({ response, json: data });
        });
    }
    await loginAs(page, 'member');
    await navigate(page, 'home');
    const card = page.locator('#home-content [data-plugin-surface]');
    await expect(card).toContainText('<img src=x>');
    await expect(card.locator('img')).toHaveCount(0);
    await expect(page.locator('#home-content [data-widget]').first()).toHaveAttribute('data-widget', widget.key);
    await navigate(page, 'profile');
    await expect(page.locator('#profile-plugin-panels')).toContainText('Spielertipp');
    await page.locator('.dashboard-options summary').press('Enter');
    await expect(page.locator('#dashboard-widgets li').first()).toContainText(widget.title);
    await page.locator('#nav-search').click();
    await expect(page.locator('#command-query')).toBeFocused();
    await page.locator('#command-query').fill('Spielideen');
    await expect(page.locator('#command-results')).toContainText('Spielideen');
    await page.keyboard.press('Enter');
    await expect(page.locator('#plugin-root')).toContainText('Quizrunde');
    await page.evaluate(async () => (await import('/js/core/plugins.js')).setPluginPageEnabled('surface-demo', false));
    await expect(page).toHaveURL(/#events$/);
    await expect(page.locator('#nav-p-surface-demo-link')).toHaveCount(0);
    await navigate(page, 'home');
    await expect(page.locator('#home-content [data-widget="week"]')).toBeVisible();
    await expect(card).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(isMobile ? 375 : 1440);
    expect(errors).toEqual([]);
});
