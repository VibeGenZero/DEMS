const { test, expect } = require('@playwright/test');
const { loginAs, navigate, watchErrors } = require('./helpers');

test.use({ locale: 'en-US' });

test('German headings and long replacement text reflow on an English browser', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    const long = 'Terminübersicht für die gemeinsame Community und alle Interessengruppen';
    await page.setViewportSize({ width: isMobile ? 375 : 1440, height: 900 });
    await page.emulateMedia({ colorScheme: isMobile ? 'light' : 'dark', reducedMotion: 'reduce' });
    await page.route('**/js/core/messages.js*', async route => {
        const response = await route.fetch();
        const body = (await response.text()).replace('Deine Woche', long).replace('Abstimmungen', 'Gemeinsame Terminabstimmungen');
        await route.fulfill({ response, body });
    });
    await loginAs(page, 'member');
    await navigate(page, 'home');
    await expect(page.locator('#home-title')).toContainText('Hallo');
    const heading = page.locator('#home-content [data-widget="week"] h3');
    await expect(heading).toContainText(long);
    await expect(page.locator('#nav-polls a')).toContainText('Gemeinsame Terminabstimmungen');
    await expect(page.locator('#nav-profile a')).toContainText('Mein Profil');
    expect(await page.evaluate(() => {
        const elements = [...document.querySelectorAll('#home-content h3, #main-navbar, #nav-polls a')];
        return document.documentElement.scrollWidth <= innerWidth && elements.every(el => el.scrollWidth <= el.clientWidth + 1);
    })).toBe(true);
    expect(errors).toEqual([]);
});
