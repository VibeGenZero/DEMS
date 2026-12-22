/**
 * Smoke tour: every persona walks through the core pages on desktop and phone.
 * Seed data: dev/seedData.js (dev mock mode).
 */
const { test, expect } = require('@playwright/test');
const { PERSONAS } = require('../dev/mockGuild');
const { watchErrors, loginAs, openMenu, navigate, waitForDialog, closeEditor } = require('./helpers');

for (const persona of PERSONAS) {
    test(`tour as ${persona.id}`, async ({ page }) => {
        const errors = watchErrors(page);
        await loginAs(page, persona.id);

        // Event overview -> event page
        await expect(page.locator('#events-grid .event-card').first()).toBeVisible();

        // Grid/calendar switch, month arrows and category filter run as data-click actions
        await page.locator('#view-calendar-btn').click();
        await expect(page.locator('#events-calendar')).toBeVisible();
        await page.locator('#events-calendar [data-click="shiftCalendarMonth"][data-delta="1"]').click();
        await page.locator('#view-grid-btn').click();
        await expect(page.locator('#events-grid')).toBeVisible();
        await page.locator('#category-filter-bar .chip', { hasText: 'Gaming' }).click();
        await expect(page.locator('#events-grid .event-card', { hasText: 'Community-Spieleabend' })).toBeVisible();
        await expect(page.locator('#events-grid')).not.toContainText('Raid: Schattenfestung');
        await page.locator('#category-filter-bar .chip', { hasText: 'Alle' }).click();

        await page.locator('#events-grid .event-card', { hasText: 'Community-Spieleabend' }).click();
        await expect(page.locator('#event-detail-section')).toBeVisible();
        await expect(page.locator('#detail-title')).toHaveText('Community-Spieleabend');

        await navigate(page, 'polls');
        await expect(page.locator('#polls-open .poll-card').first()).toBeVisible();

        await navigate(page, 'profile');
        await expect(page.locator('#profile-card')).toContainText(persona.displayName);

        await navigate(page, 'info');

        const isAdmin = persona.id === 'admin';
        if (isAdmin) {
            await navigate(page, 'admin');
            await expect(page.locator('#admin-events-table .data-table tbody tr').first()).toBeVisible();
            // Audit log opens and closes through actions
            await page.locator('#admin-tools-toggle').click();
            await page.locator('[data-click="loadAuditLog"]').click();
            await expect(page.locator('#audit-log-container')).toBeVisible();
            await page.locator('#audit-log-container [data-click="hide"]').click();
            await expect(page.locator('#audit-log-container')).toBeHidden();
            // Event wizard: open, next, step dot, back, close
            await page.locator('[data-click="showCreateEvent"]').first().click();
            await expect(page.locator('#event-editor-section')).toBeVisible();
            await page.locator('#event-title').fill('E2E-Rundgang');
            await page.locator('#wizard-btn-next').click();
            await expect(page.locator('#wizard-step-counter')).toHaveText('Schritt 2 von 5');
            await page.locator('#event-editor-section [data-click="wizardGoTo"][data-step="4"]').click();
            await expect(page.locator('#wizard-step-counter')).toHaveText('Schritt 4 von 5');
            await page.locator('#wizard-btn-back').click();
            await expect(page.locator('#wizard-step-counter')).toHaveText('Schritt 3 von 5');
            await closeEditor(page);
            await navigate(page, 'bot-control');
            await page.locator('[data-click="loadBotSettings"]').click();
        } else {
            await openMenu(page);
            await expect(page.locator('#nav-admin')).toBeHidden();
            // A member who types the address lands on the overview
            await page.goto('/#admin');
            await expect(page.locator('#events-section')).toBeVisible();
            await expect(page.locator('#admin-section')).toBeHidden();
        }

        expect(errors).toEqual([]);
    });
}

test('the raid shows the role picker to the raider and stays locked for others', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'raider');
    await page.goto('/#event/dev-event-role');
    await expect(page.locator('#slot-picker-area')).toBeVisible();
    await expect(page.locator('#detail-no-access')).toBeHidden();

    // Slot choice and wish roles run as data-click actions
    const firstSlot = page.locator('#slot-picker-cards [data-click="selectPrimarySlot"]').first();
    await firstSlot.click();
    await expect(firstSlot).toHaveClass(/selected/);
    const firstWish = page.locator('#slot-alt-chips [data-click="toggleAltSlot"]').first();
    await firstWish.click();
    await expect(firstWish).toHaveClass(/selected/);

    // Stop the previous page's requests before manually replacing its cookie jar.
    // Otherwise an expected 401 can trigger the revocation flow during the next login.
    await page.goto('/healthz');
    await page.context().clearCookies();
    await loginAs(page, 'member');
    await page.goto('/#event/dev-event-role');
    await expect(page.locator('#detail-no-access')).toBeVisible();
    expect(errors).toEqual([]);
});

test('logging out leads back to the login page', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    await openMenu(page, 'account');
    await page.locator('#logout-btn').click();
    await expect(page.locator('#login-section')).toBeVisible();
    expect(errors).toEqual([]);
});

test('the raider votes in the open poll', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'raider');
    await navigate(page, 'polls');
    await page.locator('#polls-open .poll-card').first().click();
    await expect(page.locator('#poll-detail-section')).toBeVisible();
    const yes = page.locator('#poll-detail [data-click="setPollVote"][data-state="yes"]').first();
    await yes.click();
    await expect(page.locator('#poll-detail [data-click="setPollVote"][data-state="yes"]').first()).toHaveAttribute('aria-pressed', 'true');
    expect(errors).toEqual([]);
});

test('the news dialog closes with "Verstanden" (D-13: no checkbox, no own action)', async ({ page }) => {
    const errors = watchErrors(page);
    // Skip only the boot animation, so the news dialog shows
    await page.addInitScript(() => localStorage.setItem('dems_boot_ts', String(Date.now())));
    await page.goto('/auth/dev-login/member');
    const dialog = await waitForDialog(page, '#updatesModal');
    await dialog.locator('.modal-footer .btn-accent').click();
    await expect(dialog).toBeHidden();
    expect(errors).toEqual([]);
});

// The safety net of D-01: with the strict CSP a forgotten inline handler is blocked,
// and Chromium reports that as a console error, so every tour step fails on it
test('the error watch reports a blocked inline handler', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    await page.evaluate(() => {
        const probe = document.createElement('button');
        probe.id = 'csp-probe';
        probe.setAttribute('onclick', 'void 0');
        document.body.appendChild(probe);
    });
    await page.locator('#csp-probe').click({ force: true });
    await expect.poll(() => errors.join('\n')).toMatch(/inline event handler violates .*'script-src-attr 'none''/);
});
