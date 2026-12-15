/**
 * Service status (docs/wiki/concepts/service-status.md): an outage answered by
 * /api/status shows the login notice and the member banner; the admin card
 * "Dienste" lists every service of the dev mock server.
 */
const { test, expect } = require('@playwright/test');
const { watchErrors, loginAs } = require('./helpers');
const { version } = require('../updates.json');

const OUTAGE = {
    overall: 'down',
    services: [
        { id: 'discordLogin', label: 'Discord-Login', state: 'down', message: 'Die Anmeldung über Discord ist gerade gestört.' },
        { id: 'discordApi', label: 'Discord-API', state: 'down', message: 'Discord antwortet gerade nicht zuverlässig. Login und Discord-Bot können deshalb eingeschränkt sein.' },
        { id: 'bot', label: 'Discord-Bot', state: 'down', message: 'Der Discord-Bot ist gerade nicht erreichbar.' },
        { id: 'database', label: 'Datenbank', state: 'ok', message: '' }
    ]
};

const fakeOutage = (page) => page.route('**/api/status', route => route.fulfill({ json: OUTAGE }));

test('logged out, a Discord outage is named above the login button', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await fakeOutage(page);
    await page.addInitScript((currentVersion) => {
        localStorage.setItem('dems_boot_ts', String(Date.now()));
        localStorage.setItem('dems_last_seen_version', currentVersion);
    }, version);
    await page.goto('/');
    await expect(page.locator('#login-section')).toBeVisible();
    await expect(page.locator('#login-service-notice')).toBeVisible();
    await expect(page.locator('#login-service-notice')).toContainText('Discord antwortet gerade nicht zuverlässig');
    await expect(page.locator('#service-status-banner')).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('login-outage.png') });
    expect(errors).toEqual([]);
});

test('a member sees the banner and can hide it', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await fakeOutage(page);
    await loginAs(page, 'member');
    const banner = page.locator('#service-status-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Der Discord-Bot ist gerade nicht erreichbar.');
    await expect(banner.locator('a[href="#system"]')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('member-banner.png') });
    await banner.getByRole('button', { name: 'Ausblenden' }).click();
    await expect(banner).toBeHidden();
    expect(errors).toEqual([]);
});

test('admins see every service in System › Übersicht and can check now', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await loginAs(page, 'admin');
    await page.goto('/#system');
    const list = page.locator('#system-service-list');
    await expect(list.locator('.system-service-row')).toHaveCount(5);
    await page.locator('#system-service-check').click();
    await expect(page.locator('#system-service-checked')).toContainText('Zuletzt geprüft');
    await expect(list.locator('[data-service="database"] .chip')).toHaveText('in Ordnung');
    await page.locator('#system-service-card').screenshot({ path: testInfo.outputPath('admin-card.png') });
    expect(errors).toEqual([]);
});
