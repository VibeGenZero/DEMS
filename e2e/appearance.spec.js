/** Browser-local appearance choices and keyboard navigation on desktop and phone. */
const { test, expect } = require('@playwright/test');
const { watchErrors, loginAs, navigate, waitForDialog } = require('./helpers');

const height = locator => locator.evaluate(element => element.getBoundingClientRect().height);

async function expectRing(locator) {
    await expect(locator).toHaveCSS('outline-style', 'solid');
    await expect(locator).toHaveCSS('outline-width', '2px');
    await expect(locator).toBeInViewport();
}

async function expectNoOverflow(locator) {
    const overflow = await locator.evaluate(element => {
        const { left, right } = element.getBoundingClientRect();
        return [...element.querySelectorAll('*')].filter(child => {
            const box = child.getBoundingClientRect();
            return box.width && (box.left < Math.max(left, 0) - 1 || box.right > Math.min(right, document.documentElement.clientWidth) + 1);
        }).map(child => child.id || child.className);
    });
    expect(overflow).toEqual([]);
}

for (const colorScheme of ['light', 'dark']) {
    test(`keyboard choices, density samples and focus with the ${colorScheme} scheme`, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        if (isMobile) await page.setViewportSize({ width: 375, height: 844 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'no-preference' });
        await loginAs(page, 'admin');
        await navigate(page, 'profile');
        const root = page.locator('html');
        await expect(root).toHaveAttribute('data-bs-theme', colorScheme);
        const preview = page.locator('#density-preview');
        const motion = page.locator('#motion-choice');
        await expect(page.locator('#density-choice-comfortable')).toBeChecked();
        await expectNoOverflow(page.locator('.theme-setting'));
        const original = await height(preview);
        const fieldHeight = await height(motion);
        await page.locator('#theme-choice-system').focus();
        await page.keyboard.press('Tab');
        await expect(page.locator('#density-choice-comfortable')).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('#density-choice-compact')).toBeChecked();
        await expectRing(page.locator('label:has(#density-choice-compact)'));
        expect(await height(preview)).toBeLessThan(original);
        if (isMobile) expect(await height(motion)).toBe(fieldHeight);
        await page.keyboard.press('Tab');
        await expect(motion).toBeFocused();
        await expectRing(motion);
        // Type-ahead selects "Ausschalten" even when End scrolls the page.
        await page.keyboard.press('a');
        await expect(root).toHaveAttribute('data-motion', 'reduce');
        await page.reload();
        await expect(root).toHaveAttribute('data-density', 'compact');
        await expect(root).toHaveAttribute('data-motion', 'reduce');
        await expect(page.locator('#density-choice-compact')).toBeChecked();
        await expect(motion).toHaveValue('reduce');
        await expectNoOverflow(page.locator('.theme-setting'));

        await navigate(page, 'debug');
        const samples = page.locator('#sg-density');
        await expectNoOverflow(samples);
        const comfortable = samples.locator('[data-density="comfortable"]');
        const compact = samples.locator('[data-density="compact"]');
        for (const selector of ['.glass-card', '.data-table tbody tr:first-child', '.btn', '.form-control']) {
            const normal = await height(comfortable.locator(selector));
            const smaller = await height(compact.locator(selector));
            if (isMobile && ['.btn', '.form-control'].includes(selector)) expect(smaller).toBe(normal);
            else expect(smaller).toBeLessThan(normal);
        }
        // Open a real Bootstrap dialog and keep the keyboard on its trigger after dismissal.
        const opener = compact.locator('button');
        await compact.locator('input').focus();
        await page.keyboard.press('Tab');
        await expectRing(opener);
        await page.keyboard.press('Enter');
        const modal = await waitForDialog(page, '#confirmModal');
        await expect(modal).toHaveCSS('transition-duration', '0s');
        expect(await modal.locator('.modal-dialog').evaluate(dialog => gsap.isTweening(dialog))).toBe(false);
        await page.keyboard.press('Tab');
        await expectRing(modal.locator(':focus'));
        await page.keyboard.press('Escape');
        await expect(modal).toBeHidden();
        await expect(opener).toBeFocused();
        expect(errors).toEqual([]);
    });
}

for (const source of ['profile', 'system']) {
    test(`reduced motion from the ${source} opens and closes an event without a flight`, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        if (isMobile) await page.setViewportSize({ width: 375, height: 844 });
        await loginAs(page, 'member');
        if (source === 'system') await page.emulateMedia({ reducedMotion: 'reduce' });
        else {
            await navigate(page, 'profile');
            await page.locator('#motion-choice').selectOption('reduce');
            await navigate(page, 'events');
        }
        await page.evaluate(() => {
            window.flightSeen = false;
            new MutationObserver(() => { window.flightSeen = true; }).observe(document.querySelector('#card-flight'), { childList: true });
        });
        const card = page.locator('#events-grid [data-event-id="dev-event-open"]');
        await card.focus();
        await page.keyboard.press('Enter');
        const back = page.locator('#event-detail-section [data-click="closeEventPage"]');
        await expect(back).toBeFocused();
        await expectRing(back);
        await page.keyboard.press('Escape');
        await expect(card).toBeFocused();
        await expectRing(card);
        expect(await page.evaluate(() => window.flightSeen)).toBe(false);
        expect(errors).toEqual([]);
    });
}

test('storage blocked at startup still allows the profile and temporary choices', async ({ page }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
    });
    await page.goto('/auth/dev-login/member');
    const dialog = await waitForDialog(page, '#updatesModal');
    await dialog.locator('.modal-footer .btn-accent').click();
    await expect(dialog).toBeHidden();
    await navigate(page, 'profile');
    await expect(page.locator('#density-choice-comfortable')).toBeChecked();
    await expect(page.locator('#motion-choice')).toHaveValue('system');
    await page.locator('label:has(#density-choice-compact)').click();
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
    expect(errors).toEqual([]);
});
