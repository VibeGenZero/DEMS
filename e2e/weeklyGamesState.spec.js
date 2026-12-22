const { test, expect } = require('@playwright/test');
const { loginAs, waitForDialog, watchErrors } = require('./helpers');

for (const [width, colorScheme, persona] of [[375, 'light', 'newbie'], [1440, 'dark', 'admin']]) {
    test('voluntary play times and skipped weekly games survive reload at ' + width, async ({ page }) => {
        const errors = watchErrors(page);
        await page.setViewportSize({ width, height: 840 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await loginAs(page, persona);
        await page.goto('/#p/spielesuche');
        const profile = page.locator('#sg-nav [data-view=profile]');
        await profile.press('Enter');
        const consent = page.locator('#sg-share-times');
        await expect(consent).not.toBeChecked();
        await consent.press('Space');
        await page.locator('#sg-match-games').fill('Kartabend, Schach');
        await page.locator('#sg-match-platforms').fill('PC');
        await page.locator('#sg-match-languages').fill('Deutsch');
        await page.getByRole('button', { name: 'Zeitfenster hinzufügen' }).click();
        const slots = page.locator('#sg-windows fieldset');
        await expect(slots).toHaveCount(2);
        await slots.last().getByLabel('Wochentag').selectOption('7');
        await slots.last().getByLabel('Von').fill('22:00');
        await slots.last().getByLabel('Bis').fill('02:00');
        const save = page.locator('[data-action=saveProfile]');
        await save.click();
        await expect(page.locator('#sg-dirty')).toBeEmpty();
        await page.reload();
        await profile.press('Enter');
        await expect(consent).toBeChecked();
        await expect(slots).toHaveCount(2);
        await consent.uncheck();
        await save.click();
        await expect(page.locator('#sg-dirty')).toBeEmpty();
        await page.locator('#sg-new').click();
        await page.locator('#sg-game').fill('Kartabend');
        await page.locator('#sg-plan').check();
        await page.locator('#sg-start').fill(new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10) + 'T20:00');
        await page.locator('#sg-weekly').check();
        await page.locator('#sg-series-zone').fill('Europe/Berlin');
        await page.locator('#sg-weeks').fill('3');
        await page.getByRole('button', { name: 'Runde planen' }).click();
        const dates = page.locator('#sg-series li');
        await expect(dates).toHaveCount(3);
        await expect(dates.first()).toContainText('20:00');
        const card = page.locator('#sg-games article').filter({ hasText: 'Kartabend' });
        await card.getByRole('button', { name: /Details/ }).click();
        if (persona === 'admin') {
            await card.getByRole('button', { name: 'Evententwurf öffnen' }).press('Enter');
            await expect(page.locator('#event-title')).toHaveValue('Kartabend');
            await expect(page.locator('#event-status')).toHaveValue('draft');
            await expect(page.locator('#event-max')).toHaveValue('4');
        } else {
            await card.getByRole('link', { name: 'Event vorschlagen' }).press('Enter');
            await expect(page.locator('#es-title')).toHaveValue('Kartabend');
            await expect(page.locator('#es-title')).toBeFocused();
            await expect(page.locator('#es-page')).toContainText('4 Plätze');
            await page.locator('#es-submit-btn').press('Enter');
            await expect(page.locator('#es-title')).toHaveValue('');
            await expect(page.locator('#es-page')).toContainText('Kartabend');
        }
        await page.goto('/#p/spielesuche');
        if (persona === 'admin') {
            await page.getByRole('button', { name: 'Verwerfen', exact: true }).click();
        }
        await expect(dates).toHaveCount(3);
        const omitted = await dates.nth(1).locator('time').getAttribute('datetime');
        await dates.nth(1).getByRole('button', { name: /Auslassen/ }).press('Enter');
        await waitForDialog(page, '#confirmModal');
        await page.locator('#confirm-modal-ok').click();
        await expect(dates).toHaveCount(2);
        await page.reload();
        await expect(dates).toHaveCount(2);
        await expect(page.locator('#sg-series time[datetime="' + omitted + '"]')).toHaveCount(0);
        await page.getByRole('button', { name: 'Serie beenden' }).press('Enter');
        await waitForDialog(page, '#confirmModal');
        await page.locator('#confirm-modal-ok').click();
        await expect(page.locator('#sg-series')).toBeHidden();
        await profile.click();
        await expect(consent).not.toBeChecked();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(errors).toEqual([]);
    });
}
