const { test, expect } = require('@playwright/test');
const { loginAs, waitForDialog, watchErrors } = require('./helpers');
const { version } = require('../updates.json');

test.beforeEach(async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 375, height: 812 });
});

test('a Discord link beats the home preference after signing in and accepting the policy', async ({ page }) => {
    const errors = watchErrors(page);
    await page.addInitScript(current => {
        localStorage.setItem('dems_boot_ts', String(Date.now()));
        localStorage.setItem('dems_last_seen_version', current);
    }, version);
    await page.goto('/#event/dev-event-open');
    await expect(page.locator('#login-section')).toBeVisible();
    await expect(page.locator('#nav-home')).toBeHidden();

    // Keep the mock server's privacy policy unchanged for other test users.
    let accepted = false;
    await page.route('**/auth/me', async route => {
        const response = await route.fetch();
        const me = await response.json();
        await route.fulfill({ json: { ...me, startPage: 'home', privacyRequired: !accepted, privacyVersion: 1 } });
    });
    await page.route('**/api/privacy', route => route.fulfill({
        json: { markdown: '# Datenschutz', updatedAt: new Date().toISOString(), version: 1 }
    }));
    await page.route('**/api/user/privacy/accept', route => {
        accepted = true;
        return route.fulfill({ json: { success: true, version: 1 } });
    });
    await page.goto('/auth/dev-login/member');
    const dialog = await waitForDialog(page, '#privacyConsentModal');
    await expect(page.locator('#home-section')).toBeHidden();
    await expect(page.locator('#event-detail-section')).toBeHidden();
    await dialog.locator('#privacy-accept-btn').click();
    await expect(page).toHaveURL(/#event\/dev-event-open$/);
    await expect(page.locator('#detail-title')).toHaveText('Community-Spieleabend');
    // End the event view before dev-login rotates the session. Otherwise delayed
    // participant requests can signal a logout and interrupt the second visit.
    await page.goto('/healthz');
    await page.goto('/auth/dev-login/member');
    await expect(page).toHaveURL(/#home$/);
    await expect(page.locator('.home-feature')).toContainText('Live: Speedrun-Marathon');
    await expect(page.locator('.home-feature')).toContainText('Läuft gerade');
    expect(errors).toEqual([]);
});

for (const colorScheme of ['light', 'dark']) {
    test(`Start retries by keyboard and expires an offer in place (${colorScheme})`, async ({ page }) => {
        const errors = watchErrors(page);
        await page.emulateMedia({ colorScheme });
        await page.clock.install();
        let attempts = 0;
        await page.route('**/api/user/dashboard', route => {
            if (!attempts++) return route.fulfill({ status: 503, json: {} });
            const soon = new Date(Date.now() + 60000).toISOString();
            const nextEvent = { id: 'dev-event-open', title: 'Gemeinsamer Spieleabend', startDate: soon };
            return route.fulfill({ json: {
                nextEvent,
                week: [nextEvent, { ...nextEvent, id: 'dev-event-form', title: 'A'.repeat(90) }],
                tasks: [
                    { type: 'offer', id: 'dev-event-full', title: 'Ein freier Platz', deadline: soon },
                    { type: 'confirm', id: 'dev-event-form', title: 'Zusage', deadline: new Date(Date.now() + 180000).toISOString() },
                    { type: 'poll', id: 'dev-poll-raid', title: 'Nächster Raid', deadline: null }
                ]
            } });
        });
        // Install routing before the service worker can take control of this page.
        await loginAs(page, 'member');
        const start = page.locator('nav a[href="#home"]:visible');
        await start.press('Enter');
        await expect(start).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('#home-title')).toBeFocused();
        const retry = page.getByRole('button', { name: 'Wiederholen', exact: true });
        await expect(retry).toBeVisible();
        await page.keyboard.press('Tab');
        await expect(retry).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.locator('#home-countdown .countdown-item')).toHaveCount(4);
        await expect(page.locator('html')).toHaveAttribute('data-bs-theme', colorScheme);
        const tasks = page.locator('#home-tasks');
        await expect(tasks.getByText('Wartelistenangebot')).toBeVisible();
        await expect(tasks.getByText('Fest zusagen')).toBeVisible();
        const poll = tasks.getByRole('link', { name: /Abstimmen/ });
        await expect(poll).toHaveAttribute('href', '#poll/dev-poll-raid');
        expect(await page.locator('#home-section').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
        await poll.focus();
        await page.clock.fastForward(65000);
        await expect(tasks.getByText('Wartelistenangebot')).toHaveCount(0);
        await expect(poll).toBeFocused();
        await page.locator('.home-feature a').press('Enter');
        await expect(page.locator('#detail-title')).toHaveText('Community-Spieleabend');
        expect(errors).toEqual([]);
    });
}
