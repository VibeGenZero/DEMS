/** The public page must not displace login or the original Discord link. */
const { test, expect } = require('@playwright/test');
const { watchErrors, navigate, openMenu } = require('./helpers');
const { version } = require('../updates.json');

for (const colorScheme of ['light', 'dark']) {
    test(`published welcome page, login link and member-only content in ${colorScheme} mode`, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        if (isMobile) await page.setViewportSize({ width: 375, height: 844 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await page.addInitScript(currentVersion => {
            localStorage.setItem('dems_boot_ts', String(Date.now()));
            localStorage.setItem('dems_last_seen_version', currentVersion);
        }, version);
        const title = text => ({ type: 'title', settings: { text } });
        const welcome = [
            title('Treffpunkt für alle'),
            { type: 'text', settings: { text: 'Willkommen ' + 'Spieleabend'.repeat(14) } },
            { type: 'discord', settings: { url: 'https://discord.gg/team' } },
            { type: 'imprint', settings: { url: 'https://example.org/impressum' } }
        ];
        await page.route('**/api/site', route => route.fulfill({ json: { mode: 'public', blocks: welcome } }));
        await page.route('**/api/site/member', route => route.fulfill({ json: { mode: 'members', blocks: [title('Interner Wochenplan')] } }));
        await page.goto('/#events/dev-event-open');
        await expect(page.locator('#login-minipage')).toContainText('Treffpunkt für alle');
        const login = page.locator('#login-section a[href="/auth/discord"]');
        await expect(login).toBeVisible();
        await login.focus();
        await expect(login).toBeFocused();
        await expect(page.getByRole('link', { name: 'Discord beitreten' })).toHaveAttribute('rel', 'noopener noreferrer');
        await expect(page.getByRole('link', { name: 'Impressum' })).toHaveAttribute('href', 'https://example.org/impressum');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await page.keyboard.press('Enter');
        await page.locator('a[href="/auth/dev-login/member"]').click();
        await expect(page).toHaveURL(/#event\/dev-event-open$/);
        await expect(page.locator('#detail-title')).toContainText('Community-Spieleabend');
        await navigate(page, 'events');
        await expect(page.locator('#member-minipage')).toContainText('Interner Wochenplan');
        await openMenu(page, 'account');
        await page.locator('#logout-btn').click();
        await expect(page.locator('#login-minipage')).toBeVisible();
        await expect(page.locator('#member-minipage')).toBeEmpty();
        expect(errors).toEqual([]);
    });
}

test('a long public MiniPage starts below the navbar and the clock uses the chosen palette', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    if (isMobile) await page.setViewportSize({ width: 375, height: 844 });
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('dems_boot_ts', String(Date.now())));
    const when = new Date(Date.now() + 86400000).toISOString();
    const item = { title: 'Gemeinsamer Spieleabend', target: '#event/dev-event-open', startDate: when };
    const theme = { colors: { background: '#101421', foreground: '#f4f4ff', accent: '#88e4da' }, font: 'display' };
    const blocks = [
        { type: 'title', settings: { text: 'Willkommen zum Spieleabend' } },
        { type: 'countdown', settings: { items: [item] } },
        { type: 'events', settings: { items: [item, ...Array.from({ length: 9 }, (_, i) =>
            ({ ...item, title: 'Weiteres Spiel ' + i, target: '#event/extra-' + i }))] } }
    ];
    await page.route('**/api/site', route => route.fulfill({ json: { mode: 'public', theme, blocks } }));
    await page.goto('/');
    const panel = page.locator('#login-minipage');
    const login = page.locator('#login-section .login-card');
    const clock = panel.locator('.countdown-value').first();
    await expect(clock).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const top = (await page.locator('#main-navbar').boundingBox()).height;
    for (const section of [panel, login]) {
        expect((await section.boundingBox()).y).toBeGreaterThanOrEqual(top);
    }
    await expect(page.locator('.login-actions a[href="/auth/discord"]')).toBeInViewport();
    await expect(panel.getByText('Gemeinsamer Spieleabend', { exact: true })).toHaveCount(1);
    await expect(panel).toContainText('Weiteres Spiel 0');
    await expect(clock).toHaveCSS('color', 'rgb(136, 228, 218)');
    await expect(panel.locator('.countdown-label').first()).toHaveCSS('color', 'rgb(244, 244, 255)');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});
