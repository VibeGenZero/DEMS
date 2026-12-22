const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

for (const plugin of ['game-status', 'streaming']) {
    test('optional ' + plugin + ' uses local fixtures and never autoloads a provider', async ({ browser, baseURL, page }) => {
        await loginAs(page, 'admin');
        const context = await browser.newContext({ baseURL });
        const member = await context.newPage();
        const errors = watchErrors(member);
        const remote = [];
        await member.route(/https?:\/\/[^/]*(?:twitch|ttvnw|jtvnw)\./, route => {
            remote.push(route.request().url());
            return route.abort();
        });
        async function toggle(enabled) {
            const { token } = await (await page.request.get('/api/csrf-token')).json();
            const response = await page.request.put('/api/admin/plugins/' + plugin + '/enabled', {
                headers: { 'X-CSRF-TOKEN': token }, data: { enabled }
            });
            expect(response.ok(), await response.text()).toBe(true);
        }
        await toggle(true);
        try {
            await loginAs(member, 'member');
            await member.goto('/#home');
            const widget = member.locator('[data-plugin-surface="' + plugin + '"]');
            await expect(widget).toBeVisible();
            if (plugin === 'streaming') {
                const link = widget.locator('a[href^="https://www.twitch.tv/"]');
                await expect(link).toHaveAttribute('href', 'https://www.twitch.tv/teamplay');
                await expect(link).toContainText('seit');
            } else await expect(widget).toContainText('7/24');
            await widget.locator('a[href^="#p/"]').press('Enter');
            const root = member.locator('#plugin-root');
            await expect(root).toContainText(plugin === 'game-status' ? 'Survival' : 'Teamplay');
            for (const width of [375, 1440]) {
                for (const colorScheme of ['light', 'dark']) {
                    await member.setViewportSize({ width, height: 900 });
                    await member.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                    expect(await member.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
                }
            }
            if (plugin === 'streaming') {
                const box = root.getByRole('checkbox', { name: 'Teamplay' });
                await box.press('Space');
                await expect(box).toBeEnabled();
                await expect(box).toBeChecked();
                await expect(box).toBeFocused();
                await expect(root.locator('iframe, video, audio, img')).toHaveCount(0);
                await box.press('Space');
                await expect(box).not.toBeChecked();
            } else {
                await root.getByRole('button', { name: 'Aktualisieren' }).press('Enter');
                await expect(root).toContainText('7 von 24');
                await expect(root).toContainText('Offline');
            }
            expect(remote).toEqual([]);
            expect(errors).toEqual([]);
        } finally {
            await context.close();
            await toggle(false);
        }
    });
}
