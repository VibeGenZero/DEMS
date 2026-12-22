/** Admin events and wizard feedback in both densities and colour schemes. */
const { test, expect } = require('@playwright/test');
const { watchErrors, loginAs, navigate } = require('./helpers');

const LONG_TITLE = 'Gemeinschaftsveranstaltung mit Vorbereitungstreffen und Teilnehmerregistrierungsbestätigung';

async function expectWithinPage(elements) {
    const outside = await elements.evaluateAll(nodes => nodes.filter(node => {
        const { left, right } = node.getBoundingClientRect();
        return left < -1 || right > document.documentElement.clientWidth + 1 || node.scrollWidth > node.clientWidth + 1;
    }).map(node => node.className || node.id));
    expect(outside).toEqual([]);
}

for (const colorScheme of ['light', 'dark']) {
    for (const density of ['comfortable', 'compact']) {
        test(`accessible event feedback, ${colorScheme} / ${density}`, async ({ page, isMobile }) => {
            const errors = watchErrors(page);
            if (isMobile) await page.setViewportSize({ width: 375, height: 844 });
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
            await page.addInitScript(choice => localStorage.setItem('dems_density', choice), density);
            await loginAs(page, 'admin');
            await expect(page.locator('html')).toHaveAttribute('data-bs-theme', colorScheme);
            await expect(page.locator('html')).toHaveAttribute('data-density', density);

            let requests = 0;
            let fail;
            const pending = new Promise(resolve => { fail = resolve; });
            await page.route('**/api/admin/all-events', async route => {
                if (++requests === 1) {
                    await pending;
                    return route.fulfill({ status: 503, json: { error: 'Dienst nicht erreichbar' } });
                }
                return route.fulfill({ json: [{
                    id: 'dev-event-open', title: LONG_TITLE, status: 'active', accessMode: 'open', approvalMode: 'instant',
                    startDate: new Date(Date.now() + 86400000).toISOString(), places: { text: '1 von 10 Plätzen belegt', pending: 2 }
                }] });
            });
            await navigate(page, 'admin');
            const list = page.locator('#admin-events-table');
            await expect(list.getByRole('status')).toContainText('Events werden geladen');
            fail();
            await expect(list.getByRole('alert')).toContainText('Events konnten nicht geladen werden');
            await expectWithinPage(list.locator('.load-error, .load-error h3'));
            await list.getByRole('button', { name: 'Erneut versuchen' }).press('Enter');
            const sorts = list.locator('.data-table-sort');
            await expect(sorts).toHaveCount(3);
            await expect(page.locator('#admin-stats')).toContainText('Registrierungen');
            await expectWithinPage(page.locator('#admin-stats .stat-label'));
            await expect(sorts.nth(1)).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(sorts.last()).toBeFocused();
            await page.keyboard.press('Enter');
            await expect(sorts.last()).toBeFocused();
            await expect(list.locator('th').nth(2)).toHaveAttribute('aria-sort', 'ascending');
            await expectWithinPage(list.locator('.data-table-sort, .data-table-title, .data-table-buttons, .data-table-buttons .btn'));
            const menu = list.getByRole('button', { name: /Weitere Aktionen/ });
            await menu.press('Enter');
            await expect(list.locator('.dropdown-menu')).toBeVisible();
            await expectWithinPage(list.locator('.dropdown-menu'));
            await page.keyboard.press('Escape');
            await expect(menu).toBeFocused();

            const search = page.locator('#admin-events-search');
            await search.fill('Sommerferiengemeinschaftswochenendveranstaltung');
            await expect(list).toContainText('Keine Treffer');
            await expectWithinPage(list.locator('.empty-state, .empty-state-text'));
            await list.getByRole('button', { name: 'Suche zurücksetzen' }).press('Enter');
            await expect(search).toBeFocused();
            await expect(list).toContainText(LONG_TITLE);
            expect(requests).toBe(2);

            await page.locator('#admin-section [data-click="showCreateEvent"]').click();
            const title = page.locator('#event-title');
            const banner = page.locator('#event-banner-url');
            await banner.fill('fehlerhafte Adresse');
            await page.locator('#wizard-btn-next').press('Enter');
            await expect(title).toBeFocused();
            await expect(title).toHaveAttribute('aria-invalid', 'true');
            await expect(title).toHaveAccessibleDescription('Bitte einen Titel eingeben.');
            await expect(banner).toHaveValue('fehlerhafte Adresse');
            await title.fill(LONG_TITLE);
            await expect(title).toHaveAttribute('aria-invalid', 'false');
            await page.locator('#wizard-btn-next').press('Enter');
            await expect(banner).toBeFocused();
            await expect(banner).toHaveAttribute('aria-describedby', 'event-banner-url-hint event-banner-url-feedback');
            await expectWithinPage(page.locator('#event-banner-url-feedback, #event-banner-url-hint'));
            await banner.fill('');
            await expect(banner).toHaveAttribute('aria-describedby', 'event-banner-url-hint');
            await expect(title).toHaveValue(LONG_TITLE);
            expect(errors).toEqual([]);
        });
    }
}
