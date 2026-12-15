/**
 * Maintenance dialog: start and end of a planned maintenance are picked with
 * the date picker of the app and sent as ISO dates. The save request is
 * answered in the browser, so the shared database (and every other test)
 * never sees a maintenance banner.
 */
const { test, expect } = require('@playwright/test');
const { watchErrors, loginAs, navigate, waitForDialog } = require('./helpers');

async function openMaintenanceDialog(page) {
    await loginAs(page, 'admin');
    await navigate(page, 'admin');
    await page.locator('.admin-toolbar-danger .dropdown-toggle').click();
    await page.locator('.admin-toolbar-danger [data-click="showMaintenanceModal"]').click();
    return waitForDialog(page, '#maintenanceModal');
}

test('the start and end of a planned maintenance can be picked with a time', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    let sent = null;
    await page.route('**/api/admin/maintenance', async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        sent = route.request().postDataJSON();
        return route.fulfill({ json: { success: true, settings: sent } });
    });
    const dialog = await openMaintenanceDialog(page);
    // flatpickr closes on a press outside: mousedown, or touchstart on a touch screen
    const pressOutside = () => (isMobile ? dialog.locator('.modal-title').tap() : dialog.locator('.modal-title').click());

    // The calendar opens inside the dialog, and the hour field keeps the focus
    // (the dialog's focus trap must not take it away)
    await dialog.locator('#maint-planned-start').click();
    const calendar = dialog.locator('.flatpickr-calendar.open');
    await expect(calendar).toBeVisible();
    await calendar.locator('.flatpickr-day:not(.prevMonthDay):not(.nextMonthDay)', { hasText: /^20$/ }).click();
    const hour = calendar.locator('.flatpickr-hour');
    await hour.click();
    await hour.fill('18');
    await expect(hour).toBeFocused();
    // A click outside closes the calendar and keeps the typed hour
    await pressOutside();
    await expect(calendar).toBeHidden();
    await expect(dialog.locator('#maint-planned-start')).toHaveValue(/ 18:00$/);

    // The end is picked the same way, then emptied again with "Leeren"
    await dialog.locator('#maint-planned-end').click();
    await expect(calendar).toBeVisible();
    await calendar.locator('.flatpickr-day:not(.prevMonthDay):not(.nextMonthDay)', { hasText: /^21$/ }).click();
    await pressOutside();
    await expect(dialog.locator('#maint-planned-end')).not.toHaveValue('');
    await dialog.locator('[data-click="clearMaintenanceDate"][data-field="end"]').click();
    await expect(dialog.locator('#maint-planned-end')).toHaveValue('');

    await dialog.locator('[data-click="saveMaintenanceSettings"]').click();
    await expect.poll(() => sent).not.toBeNull();
    const start = new Date(sent.plannedMaintenanceStart);
    expect(sent.plannedMaintenanceStart).toMatch(/Z$/);
    expect(sent.plannedMaintenanceEnd).toBe('');
    expect(start.getDate()).toBe(20);
    expect(start.getHours()).toBe(18);
    expect(errors).toEqual([]);
});
