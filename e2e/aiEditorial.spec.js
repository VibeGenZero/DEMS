const { test, expect } = require('@playwright/test');
const { loginAs, waitForDialog, watchErrors } = require('./helpers');

const go = (page, hash) => page.evaluate(route => { location.hash = route; }, hash);

async function review(page, kind, field, before) {
    const tools = page.locator('[data-proposal="' + kind + '"]');
    const generate = tools.locator('[data-click="requestTextProposal"]');
    await field.fill(before);
    await expect(generate).toBeVisible();
    await generate.press('Enter');
    const accept = tools.locator('[data-click="acceptTextProposal"]');
    await expect(accept).toBeFocused();
    await expect(tools).toContainText('Vorher');
    await expect(tools).toContainText('Nachher');
    await expect(field).toHaveValue(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await accept.press('Enter');
    await expect(field).not.toHaveValue(before);
    const undo = tools.locator('[data-click="undoTextProposal"]');
    await undo.press('Enter');
    await expect(field).toHaveValue(before);
    await expect(field).toBeFocused();
}

for (const colorScheme of ['light', 'dark']) {
    test('editable website, news and announcement proposals never publish or send in ' + colorScheme, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        await page.setViewportSize({ width: isMobile ? 375 : 1440, height: 900 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await loginAs(page, 'admin');
        const changes = [];
        page.on('request', request => {
            if (request.method() !== 'GET' && /\/api\/(site\/editor\/(draft|publish)|admin\/events\/[^/]+\/announce|community\/editor$)/.test(request.url())) {
                changes.push(request.url());
            }
        });
        await go(page, '#admin');
        const row = page.locator('#admin-events-table tbody tr', { hasText: 'Community-Spieleabend' });
        await row.locator('[data-bs-toggle="dropdown"]').click();
        await row.locator('.dropdown-item', { hasText: 'Ankündigen' }).click();
        await waitForDialog(page, '#announceModal');
        await review(page, 'announcement', page.locator('#announce-text'), ' Seid dabei! ');
        await page.locator('#announceModal [data-bs-dismiss="modal"]').first().click();
        await go(page, '#insights');
        await review(page, 'insights', page.locator('#insights-note'), 'Mein Fazit');
        await go(page, '#website/editor');
        await page.locator('#site-mode').selectOption('public');
        await page.locator('#site-add').click();
        await review(page, 'website', page.locator('#site-field'), '  Unser Spieleabend  ');
        await go(page, '#community/editor');
        await waitForDialog(page, '#confirmModal');
        await page.locator('#confirm-modal-ok').click();
        await page.locator('#post-new').click();
        const article = page.locator('#post-markdown');
        await review(page, 'news', article, '  Test\n\n**Alt**  ');
        const tools = page.locator('[data-proposal="news"]');
        const generate = tools.locator('[data-click="requestTextProposal"]');
        await generate.click();
        await expect(tools.locator('[data-click="acceptTextProposal"]')).toBeVisible();
        await article.fill('Eigenes Update');
        await expect(tools.locator('[data-click="acceptTextProposal"]')).toHaveCount(0);
        await page.route('**/api/admin/ai/proposal', route => route.fulfill({ status: 503, json: { error: 'Zeitüberschreitung.' } }));
        await generate.click();
        await expect(tools).toContainText('Zeitüberschreitung.');
        await article.fill('Weiter bearbeiten');
        await expect(article).toHaveValue('Weiter bearbeiten');
        expect(changes).toEqual([]);
        expect(errors).toEqual([]);
    });
}
