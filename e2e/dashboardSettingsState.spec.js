/** This spec changes the member's real login destination. Run in server-state. */
const { test, expect } = require('@playwright/test');
const { loginAs, navigate, watchErrors } = require('./helpers');
const { version } = require('../updates.json');

const endpoint = '/api/user/dashboard/settings';
const widgets = page => page.locator('#dashboard-widgets > li');

async function save(page, action) {
    const saved = page.waitForResponse(response => response.url().endsWith(endpoint) && response.request().method() === 'PUT');
    await action();
    expect((await saved).ok()).toBe(true);
    await expect(page.locator('#dashboard-start')).toBeEnabled();
    await expect(page.locator('#dashboard-save-status')).toHaveText('Startseite gespeichert.');
}

// Cleanup has its own lifecycle, even if a timeout interrupts the mobile flow.
// Subsequent server-state specs expect a normal events-first member login.
test.afterEach(async ({ request }) => {
    await request.get('/auth/dev-login/member');
    const { token } = await (await request.get('/api/csrf-token')).json();
    const response = await request.put(endpoint, { headers: { 'X-CSRF-TOKEN': token }, data: { reset: true } });
    expect(response.ok()).toBe(true);
});

test('a reordered personal dashboard survives a fresh login on a phone', async ({ browser, page, baseURL }) => {
    const errors = watchErrors(page);
    const mobile = await browser.newPage({ baseURL, colorScheme: 'light', viewport: { width: 375, height: 812 } });
    const phoneErrors = watchErrors(mobile);
    await loginAs(page, 'member');
    await navigate(page, 'profile');
    await page.locator('.dashboard-options summary').click();
    const start = page.locator('#dashboard-start');
    try {
        await save(page, () => start.selectOption('home'));
        const up = page.getByRole('button', { name: 'Deine Woche nach oben' });
        await save(page, () => up.press('Enter'));
        await expect(up).toBeFocused();
        await expect(widgets(page).nth(1)).toContainText('Deine Woche');
        await expect(page.locator('#app-toast')).toBeHidden();
        await save(page, () => widgets(page).nth(1).locator('.bi-grip-vertical').dragTo(widgets(page).first()));
        await expect(widgets(page).first()).toContainText('Deine Woche');
        await save(page, () => page.locator('#widget-tasks').uncheck());
        await mobile.addInitScript(current => {
            localStorage.setItem('dems_boot_ts', String(Date.now()));
            localStorage.setItem('dems_last_seen_version', current);
        }, version);
        await mobile.goto('/auth/dev-login/member');
        await expect(mobile).toHaveURL(/#home$/);
        const areas = mobile.locator('#home-content [data-widget]');
        await expect(areas.first()).toHaveAttribute('data-widget', 'week');
        await expect(mobile.locator('#home-content [data-widget="tasks"]')).toHaveCount(0);
        await expect(mobile.locator('#home-content [data-widget="badges"]')).toBeVisible();
        await mobile.goto('/#profile');
        await mobile.locator('.dashboard-options summary').click();
        await expect(mobile.locator('#dashboard-start')).toHaveValue('home');
        await expect(mobile.locator('#widget-tasks')).not.toBeChecked();
        expect(await mobile.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
        await save(mobile, () => mobile.locator('#dashboard-reset').click());
        await expect(mobile.locator('#dashboard-start')).toHaveValue('events');
        await expect(mobile.locator('#widget-tasks')).toBeChecked();
        await mobile.goto('/#home');
        await expect(areas.first()).toHaveAttribute('data-widget', 'next');
        const ids = await areas.evaluateAll(rows => rows.map(row => row.dataset.widget));
        expect(new Set(ids).size).toBe(ids.length);
        expect([...errors, ...phoneErrors]).toEqual([]);
    } finally {
        await mobile.close();
    }
});
