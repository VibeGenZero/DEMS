const { test, expect } = require('@playwright/test');
const { loginAs, navigate, waitForDialog, watchErrors } = require('./helpers');

for (const width of [375, 1440]) {
    for (const colorScheme of ['light', 'dark']) {
        test(`Discord template and public news use one message at ${width} in ${colorScheme}`, async ({ page }) => {
            const errors = watchErrors(page);
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
            await loginAs(page, 'admin');
            await navigate(page, 'admin');
            await page.locator('#admin-tools-toggle').click();
            await page.locator('[data-click="showBotMessagesModal"]').click();
            const modal = await waitForDialog(page, '#botMessagesModal');
            const types = modal.locator('#msg-kind');
            await expect(types).toBeFocused();
            await types.selectOption('community');
            const template = modal.locator('#msg-template');
            const original = await template.inputValue();
            await template.fill('Club · {user.secret}');
            await modal.locator('[data-click="previewBotMessage"]').click();
            await expect(modal.getByRole('alert')).toContainText('user.secret');
            await template.fill('Club · {post.summary}');
            await modal.locator('[data-click="previewBotMessage"]').click();
            await expect(modal.locator('#msg-preview')).toContainText('Club · Wir spielen');
            await types.selectOption('report');
            await types.selectOption('community');
            await expect(template).toHaveValue('Club · {post.summary}');
            await modal.locator('[data-click="saveBotMessages"]').click();
            await expect(modal).toBeHidden();
            try {
                await page.goto('/#community/editor');
                await page.locator('#post-new').click();
                const discord = page.locator('#post-discord');
                await expect(discord).toBeHidden();
                await page.locator('#post-title').fill('Spielabend ' + width + colorScheme);
                await page.locator('#post-markdown').fill('NUR FÜR MITGLIEDER');
                await page.locator('#post-summary').fill('Wir treffen uns.');
                await page.locator('#post-category').fill('Aktuelles');
                await page.locator('#post-scope').selectOption('public');
                await page.locator('#post-status').selectOption('published');
                await expect(discord).toBeVisible();
                await expect(page.locator('#post-discordChannelId')).toHaveValue('');
                await page.locator('#post-discordChannelId').selectOption('120000000000000002');
                await page.locator('#post-discordApproved').check();
                await page.locator('[data-click="previewPostDiscord"]').focus();
                await page.keyboard.press('Enter');
                const preview = page.locator('#post-discord-preview');
                await expect(preview).toBeFocused();
                await expect(preview).toContainText('Club · Wir treffen uns.');
                await expect(preview).not.toContainText('NUR FÜR');
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
                await page.locator('#post-save').click();
                const latest = page.locator('#post-list button').first();
                await expect(latest).toContainText('Discord · Gesendet');
                await latest.click();
                const id = await page.locator('#post-discord-id').innerText();
                expect(id).toMatch(/[0-9]+/);
                for (const text of ['Erste Korrektur', 'Zweite Korrektur']) {
                    await expect(page.locator('#post-discordChannelId')).toBeDisabled();
                    await page.locator('#post-summary').fill(text);
                    await page.locator('#post-save').click();
                    await latest.click();
                    await expect(page.locator('#post-discord-id')).toHaveText(id);
                }
                await page.locator('#post-withdraw').click();
                await expect(latest).toContainText('Discord · Zurückgezogen');
                await latest.click();
                await expect(page.locator('#post-discord-id')).toHaveText(id);
                expect(errors).toEqual([]);
            } finally {
                await page.goto('/#admin');
                await page.locator('#admin-tools-toggle').click();
                await page.locator('[data-click="showBotMessagesModal"]').click();
                await waitForDialog(page, '#botMessagesModal');
                await types.selectOption('community');
                await template.fill(original);
                await modal.locator('[data-click="saveBotMessages"]').click();
                await expect(modal).toBeHidden();
            }
        });
    }
}

test('scheduled and persistent plans are off by default and can be turned off again', async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize({ width: 375, height: 900 });
    await loginAs(page, 'admin');
    await navigate(page, 'bot-control');
    const weekly = page.locator('#digest-weekly');
    const overview = page.locator('#digest-overview');
    await expect(weekly).toHaveValue('');
    await expect(overview).toHaveValue('');
    await weekly.selectOption('120000000000000002');
    await overview.selectOption('120000000000000003');
    const save = page.locator('[data-click=saveDigests]');
    await save.click();
    await expect(page.locator('#digest-result')).toContainText('aktualisiert');
    await weekly.selectOption('');
    await overview.selectOption('');
    await save.click();
    await expect(page.locator('#digest-result')).toContainText('ausgeschaltet');
    expect(errors).toEqual([]);
});
