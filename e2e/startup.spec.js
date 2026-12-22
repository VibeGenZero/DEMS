const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

test('an optional rich editor outage never blocks login or registration', async ({ page }) => {
    const errors = watchErrors(page);
    const requested = [];
    await page.route('**/vendor/easymde/**', route => {
        requested.push(route.request().url());
        return route.abort();
    });
    await loginAs(page, 'member');
    const card = page.locator('#events-grid [data-event-id="dev-event-open"]');
    await card.click();
    await expect(page.locator('#register-btn')).toBeEnabled();
    expect(requested).toEqual([]);
    expect(errors).toEqual([]);
});

test('a failed optional editor still lets admins edit their description in plain text', async ({ page }) => {
    const errors = watchErrors(page);
    await page.route('**/vendor/easymde/*.js', route => route.abort());
    await loginAs(page, 'admin');
    await page.goto('/#event-editor/new');
    await expect(page.locator('#event-editor-section')).toBeVisible();
    await expect(page.getByText('Formatierung konnte nicht geladen werden.', { exact: false })).toBeVisible();
    const area = page.locator('#event-description');
    await area.fill('Beschreibung ohne Zusatzmodul');
    await expect(area).toHaveValue('Beschreibung ohne Zusatzmodul');
    expect(errors).toEqual([]);
});

test('delayed formatting keeps early description input, validation and the unsaved draft', async ({ page }) => {
    const errors = watchErrors(page);
    const requested = Promise.withResolvers();
    const release = Promise.withResolvers();
    await page.route('**/vendor/easymde/*.js', async route => {
        requested.resolve();
        await release.promise;
        await route.continue();
    });
    try {
        await loginAs(page, 'admin');
        await page.goto('/#event-editor/new');
        await requested.promise;
        await page.locator('#event-description').fill('Erste Zeile vor dem Laden');
        await page.locator('#wizard-btn-next').press('Enter');
        const title = page.locator('#event-title');
        await expect(title).toHaveAttribute('aria-invalid', 'true');
        release.resolve();
        await expect(page.locator('#event-description-group .CodeMirror')).toBeVisible();
        await expect(title).toBeFocused();
        await expect(title).toHaveAccessibleDescription('Bitte einen Titel eingeben.');
        await expect(page.locator('#event-description-group .CodeMirror')).toContainText('Erste Zeile vor dem Laden');
        await expect.poll(() => page.evaluate(() =>
            JSON.parse(localStorage.getItem('dems_event_draft_new'))?.draft?.description
        )).toBe('Erste Zeile vor dem Laden');
        expect(errors).toEqual([]);
    } finally {
        release.resolve();
    }
});
