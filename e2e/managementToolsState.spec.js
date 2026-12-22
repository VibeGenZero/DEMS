const { test, expect } = require('@playwright/test');
const { loginAs, navigate, watchErrors } = require('./helpers');

async function write(api, method, url, data) {
    const { token } = await (await api.get('/api/csrf-token')).json();
    const res = await api.fetch(url, { method, headers: { 'X-CSRF-TOKEN': token }, data });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
}

async function layouts(page, selector) {
    for (const width of [375, 1440]) {
        for (const colorScheme of ['light', 'dark']) {
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
            await expect(page.locator(selector)).toBeVisible();
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        }
    }
}

test('audit activity links to the searchable log with independent service diagnostics', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'admin');
    await page.evaluate(() => { location.hash = '#admin'; });
    const recent = page.locator('#admin-recent-activity');
    await expect(recent.locator('li').first()).toBeVisible();
    await recent.locator('a').focus();
    await page.keyboard.press('Enter');
    const query = page.locator('#audit-query');
    await expect(query).toBeFocused();
    await expect(page.locator('#audit-metrics')).toContainText('Datenbank');
    await layouts(page, '#audit-results table');
    await query.fill('Fehlanzeige-kein-Eintrag');
    await page.locator('#audit-apply').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#audit-results')).toContainText('Keine Einträge');
    await expect(page.locator('#audit-results')).toBeFocused();
    await page.locator('#audit-clear').click();
    await expect(page.locator('#audit-results table')).toBeVisible();
    await expect(page.locator('#audit-export')).toHaveAttribute('href', /audit-log\/export/);
    expect(errors).toEqual([]);
});

test('time comparison keeps the range keyboard focus and chart cells match the table', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'admin');
    await page.evaluate(() => { location.hash = '#insights'; });
    const details = page.locator('#insights-comparison summary');
    await expect(details).toBeVisible();
    const range = page.locator('#insights-ranges [data-range="365"]');
    await range.focus();
    await page.keyboard.press('Enter');
    await expect(range).toHaveAttribute('aria-selected', 'true');
    await expect(range).toBeFocused();
    await details.focus();
    await page.keyboard.press('Enter');
    await layouts(page, '#insights-comparison details table');
    const chart = page.locator('#insights-comparison details progress');
    expect(await chart.count()).toBeGreaterThan(0);
    expect(await chart.evaluateAll(bars => bars.every(bar => bar.parentElement.textContent.trim().startsWith(String(bar.value))))).toBe(true);
    expect(errors).toEqual([]);
});

test('management tasks open a filtered list and refresh stale answers and counters together', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'admin');
    const { id } = await write(page.request, 'POST', '/api/admin/events', {
        title: 'Runde am See', status: 'active', startDate: new Date(Date.now() + 86400000).toISOString(),
        approvalMode: 'manual'
    });
    await write(page.request, 'POST', '/api/events/' + id + '/register', {});
    await page.evaluate(() => { location.hash = '#management/tasks'; });
    const endpoint = '/api/management/tasks';
    const tasks = await (await page.request.get(endpoint)).json();
    const row = tasks.items.find(item => item.kind === 'pending' && item.id === id);
    const application = row.entries[0];
    const filter = page.locator(`a[href="#event-management/${row.id}/pending"]`);
    const box = page.locator(`#managed-tasks input[value="${application.id}"]`);
    await layouts(page, '#managed-tasks');
    await filter.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#managed-registrations')).toContainText(application.name);
    await expect(page.locator('#managed-registrations select')).toHaveCount(row.entries.length);
    await page.getByRole('link', { name: 'Zur Aufgabenliste' }).click();
    await box.focus();
    await page.keyboard.press('Space');
    await expect(box).toBeChecked();
    const url = '/api/admin/registrations/' + application.id + '/status';
    try {
        await write(page.request, 'PUT', url, { status: 'accepted' });
        await box.locator('xpath=ancestor::fieldset').getByRole('button', { name: 'Ablehnen' }).click();
        await expect(page.locator('#task-feedback')).toContainText('geändert');
        await expect(box).toHaveCount(0);
        await expect(page.locator('#task-count-pending')).toHaveText(String(tasks.counts.pending - 1));
        await expect(page.locator('#task-refresh')).toBeFocused();
        expect(errors).toEqual([]);
    } finally {
        await write(page.request, 'DELETE', '/api/admin/events/' + id);
    }
});
