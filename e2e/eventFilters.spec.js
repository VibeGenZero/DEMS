const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

test.describe('filtered live series', () => {
    test.use({ serviceWorkers: 'block' });
    test('a later occurrence keeps its keyboard focus when its registration changes', async ({ page, isMobile }) => {
        const dates = ['Erster Termin', 'Zweiter Termin'].map((title, i) => ({
            id: 'date-' + i, title, startDate: new Date(Date.now() + (i + 1) * 86400000).toISOString()
        }));
        const series = { ...dates[0], seriesId: 'series', seriesDates: dates };
        await page.route('**/api/events?upcoming=1&limit=100', route => route.fulfill({ json: { data: [series] } }));
        await page.route('**/api/events/live', route => route.fulfill({ json: {
            events: [{ id: dates[1].id, myStatus: 'accepted' }]
        } }));
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await loginAs(page, 'member');
        await expect(page.locator('#events-grid')).toContainText('Erster Termin');
        if (isMobile) await page.locator('#view-list-btn').click();
        await page.locator('#events-search').fill('Zweiter');
        const card = page.locator('#events-grid [data-event-id="date-1"]');
        await expect(card).toBeVisible();
        await card.focus();
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(card).toContainText('Angemeldet');
        await expect(card).toContainText('Serie · 1 Termin');
        await expect(card).toBeFocused();
    });
});

for (const colorScheme of ['light', 'dark']) {
    test(`event filters, named presets and compact list on ${colorScheme}`, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        if (isMobile) await page.setViewportSize({ width: 375, height: 812 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await loginAs(page, 'member');
        const grid = page.locator('#events-grid');
        const panel = page.locator('#event-filter-panel');
        const cards = grid.locator('.event-card');
        const ids = () => cards.evaluateAll(elements => elements.map(el => el.dataset.eventId));
        await expect(grid).toContainText('Koop-Abend');
        await panel.locator('summary').focus();
        await page.keyboard.press('Enter');
        await panel.getByLabel('Freie Plätze').check();
        await expect(grid).not.toContainText('Koop-Abend');
        const matching = await ids();
        expect(matching.length).toBeGreaterThan(0);
        await page.locator('#view-list-btn').click();
        await expect(grid).toHaveClass(/is-list/);
        expect(await ids()).toEqual(matching);
        await page.locator('#event-filter-name').fill('Verfügbar');
        await panel.getByRole('button', { name: 'Speichern' }).click();
        await page.reload();
        await expect(grid).toHaveClass(/is-list/);
        await expect(grid).not.toContainText('Koop-Abend');
        await panel.locator('summary').click();
        await expect(panel.getByLabel('Freie Plätze')).toBeChecked();
        await page.locator('#event-filter-name').fill('Noch Platz');
        await page.locator('#event-filter-rename').click();
        await panel.getByRole('button', { name: 'Filter zurücksetzen' }).click();
        await expect(grid).toContainText('Koop-Abend');
        await page.locator('#event-filter-saved').selectOption({ label: 'Noch Platz' });
        await expect(grid).not.toContainText('Koop-Abend');
        await page.locator('#event-filter-delete').click();
        await expect(page.locator('#event-filter-saved option')).toHaveCount(1);
        await page.locator('#events-search').fill('keine passenden Termine');
        await page.locator('#events-empty button').click();
        await expect(grid).toContainText('Koop-Abend');
        const card = cards.last();
        await card.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const scroll = await page.evaluate(() => window.scrollY);
        await card.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#event-detail-section')).toBeVisible();
        await page.goBack();
        await expect(grid).toBeVisible();
        await expect(card).toBeFocused();
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(scroll, -1);
        expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBeTruthy();
        expect(errors).toEqual([]);
    });
}
