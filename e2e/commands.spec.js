const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

const search = page => page.locator('#command-query');
const trigger = page => page.locator('#nav-search');
const results = page => page.locator('#command-results');

test('only accessible destinations are searchable, pinnable and reachable by keyboard', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    if (isMobile) await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: isMobile ? 'light' : 'dark', reducedMotion: 'reduce' });
    await loginAs(page, 'member');
    await trigger(page).click();
    await expect(search(page)).toBeFocused();
    await expect(results(page)).not.toContainText('Admin');
    await search(page).fill('Mein Profil');
    const pin = page.getByRole('button', { name: 'Mein Profil anheften' });
    await pin.press('Enter');
    await expect(page.getByRole('button', { name: 'Mein Profil lösen' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger(page)).toBeFocused();
    await page.reload();
    await expect(trigger(page)).toBeVisible();
    await page.keyboard.press('Control+k');
    await expect(search(page)).toBeFocused();
    await expect(results(page).locator('li').first()).toContainText('Mein Profil');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#profile$/);
    await trigger(page).click();
    await expect(search(page)).toBeFocused();
    await search(page).fill('XYZ-no-such-destination');
    await expect(page.locator('#command-status')).toContainText('Keine Treffer');
    await page.keyboard.press('Enter');
    await expect(trigger(page)).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(isMobile ? 375 : 1440);
    expect(errors).toEqual([]);
});

test('late event results are ignored and active event links open the authorized detail', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    const field = page.locator('#events-search');
    await field.focus();
    await page.keyboard.press('Control+k');
    await expect(search(page)).toBeHidden();
    const response = await page.request.get('/api/events?upcoming=1&limit=1');
    const { data: [event] } = await response.json();
    let release;
    const slow = new Promise(resolve => { release = resolve; });
    await page.route('**/api/events?*search=slow', async route => {
        await slow;
        await route.fulfill({ json: { data: [{ id: 'late', title: 'Verspätet' }] } }).catch(() => {});
    });
    await trigger(page).click();
    await expect(search(page)).toBeFocused();
    const requested = page.waitForRequest(req => req.url().endsWith('search=slow'));
    await search(page).fill('slow');
    await requested;
    await search(page).fill(event.title);
    await expect(results(page)).toContainText(event.title);
    release();
    await expect(results(page)).not.toContainText('Verspätet');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp('#event/' + event.id + '$'));
    expect(errors).toEqual([]);
});

test('a late search response preserves keyboard focus on a pinned destination', async ({ page }) => {
    const errors = watchErrors(page);
    // Install the route before startup. The debounced search must be in flight
    // when the user pins a destination, even on a fast test machine.
    const intercepted = Promise.withResolvers();
    const pending = Promise.withResolvers();
    await page.route('**/api/events?*search=Profil', async route => {
        intercepted.resolve();
        await pending.promise;
        await route.fulfill({ json: { data: [{ id: 'late', title: 'Profilabend' }], meta: { totalPages: 1 } } });
    });
    await loginAs(page, 'member');
    await trigger(page).click();
    await expect(search(page)).toBeFocused();
    await search(page).fill('Profil');
    await intercepted.promise;
    const unpin = page.getByRole('button', { name: 'Mein Profil lösen' });
    try {
        await page.getByRole('button', { name: 'Mein Profil anheften' }).press('Enter');
        await expect(unpin).toBeFocused();
    } finally {
        pending.resolve();
    }
    await expect(results(page)).toContainText('Profilabend');
    await expect(unpin).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger(page)).toBeFocused();
    expect(errors).toEqual([]);
});
