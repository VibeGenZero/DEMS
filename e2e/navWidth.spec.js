/** The desktop header keeps one row and a single level of grouped destinations. */
const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

test('a resize during navigation keeps the marker under the destination', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop navbar');
    await loginAs(page, 'member');
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => new Promise(resolve => {
        window.addEventListener('hashchange', () => resolve(), { once: true });
        window.location.hash = '#info';
    }));
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.waitForFunction(() => !window.gsap.isTweening(document.getElementById('nav-marker')));
    const offset = await page.evaluate(() => {
        const centre = selector => {
            const box = document.querySelector(selector).getBoundingClientRect();
            return box.left + box.width / 2;
        };
        return centre('#nav-marker') - centre('#nav-more-toggle');
    });
    expect(Math.abs(offset)).toBeLessThanOrEqual(2);
});

test('one spacious row from 992 px, with grouped destinations and a separate account menu', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop navbar');
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loginAs(page, 'admin');
    const more = page.locator('#nav-more-toggle');
    const account = page.locator('#nav-account-toggle');
    const menu = page.locator('#nav-more-menu');
    await expect(more).toHaveAccessibleName(/Mehr/);
    await expect(page.locator('#nav-plugins-menu')).toBeAttached();
    await expect(page.locator('#nav-home a')).toHaveAccessibleName('Start');
    await expect(page.locator('#nav-website a')).toBeHidden();
    await expect(page.locator('#logout-btn')).toBeHidden();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [992, 1024, 1200, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const layout = await page.evaluate(() => {
            const nav = document.getElementById('main-navbar');
            const links = [...nav.querySelectorAll('#navigation-list > li > .nav-link')].filter(link => link.offsetWidth);
            const labels = [...links, ...nav.querySelectorAll('#nav-brand-name, #user-name')];
            const controls = [...links, ...nav.querySelectorAll('.navbar-brand, #nav-account-toggle, #nav-search, #nav-inbox')];
            const centres = controls.map(el => el.getBoundingClientRect().top + el.offsetHeight / 2);
            return {
                links: links.map(link => link.closest('li').id),
                overflow: nav.scrollWidth - nav.clientWidth,
                clipped: labels.filter(label => label.scrollWidth > label.clientWidth + 1).map(label => label.textContent.trim()),
                oneRow: Math.max(...centres) - Math.min(...centres) < 3,
                usable: links.every(link => link.offsetHeight >= 40 && parseFloat(getComputedStyle(link).fontSize) >= 14)
            };
        });
        expect.soft(layout, `${width} px`).toEqual({ links: ['nav-home', 'nav-events', 'nav-polls', 'nav-more'],
            overflow: 0, clipped: [], oneRow: true, usable: true });
        await more.press('Enter');
        await expect(menu).toBeInViewport({ ratio: 1 });
        await expect(page.locator('#nav-website a')).toHaveAccessibleName('Website');
        await expect(page.locator('#nav-debug a')).toHaveAccessibleName('Styling Guide');
        await expect(menu.locator('#nav-p-event-submissions-link')).toBeVisible();
        await expect(menu.locator('[data-bs-toggle="dropdown"]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(more).toBeFocused();
        await account.click();
        await expect(page.locator('#nav-profile a')).toBeVisible();
        await expect(page.locator('#logout-btn')).toBeInViewport({ ratio: 1 });
        await page.keyboard.press('Escape');
        await expect(account).toBeFocused();
    }
    await page.setViewportSize({ width: 992, height: 190 });
    await more.press('ArrowUp');
    const last = menu.locator('.dropdown-item:visible').last();
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    expect(errors).toEqual([]);
});

test('long names and a switch to mobile keep every permitted destination reachable once', async ({ page, isMobile }) => {
    test.skip(isMobile, 'resize from desktop');
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    await page.evaluate(() => {
        document.querySelector('#nav-brand-name').textContent = 'Community'.repeat(12);
        document.querySelector('#user-name').textContent = 'Mitglied'.repeat(12);
    });
    await page.setViewportSize({ width: 992, height: 720 });
    const more = page.locator('#nav-more-toggle');
    await more.click();
    await expect(page.locator('#nav-admin')).toBeHidden();
    await expect(page.locator('#nav-website')).toBeHidden();
    await expect(page.locator('#nav-info a')).toBeVisible();
    await expect(page.locator('#nav-more-menu')).toBeInViewport({ ratio: 1 });
    await page.locator('#nav-account-toggle').click();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await page.locator('#nav-profile a').click();
    await expect(page.locator('#profile-section')).toBeVisible();
    await expect(page.locator('#nav-account-menu')).toBeHidden();
    for (const width of [992, 320, 768, 1024]) {
        await page.setViewportSize({ width, height: 640 });
        await expect(page.locator('#nav-profile a')).toHaveCount(1);
        await expect(page.locator('#nav-inbox')).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        if (width < 992) {
            await page.locator('.navbar-toggler').click();
            await expect(page.locator('#navContent')).toHaveClass(/\bshow\b/);
            await expect(page.locator('#nav-profile a')).toBeVisible();
            await expect(page.locator('#logout-btn')).toBeVisible();
            await page.locator('.navbar-toggler').click();
            await expect(page.locator('#navContent')).toBeHidden();
        } else {
            await expect(page.locator('#nav-account-toggle')).toBeInViewport({ ratio: 1 });
            await expect(page.locator('#nav-account-menu')).toBeHidden();
        }
    }
    expect(errors).toEqual([]);
});
