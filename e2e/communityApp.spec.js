const { test, expect } = require('@playwright/test');
const { loginAs, navigate, watchErrors } = require('./helpers');

test('offline reload is a read-only list and an account change removes the saved dates', async ({ context, page, isMobile }) => {
    const errors = watchErrors(page);
    await page.setViewportSize({ width: isMobile ? 375 : 1440, height: 900 });
    await page.emulateMedia({ colorScheme: isMobile ? 'light' : 'dark', reducedMotion: 'reduce' });
    await loginAs(page, 'member');
    await navigate(page, 'profile');
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    const save = page.locator('#community-app-save');
    await expect(save).not.toBeChecked();
    await save.focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#community-app-status')).toContainText('Gespeichert bis');
    const storage = () => page.evaluate(() => JSON.parse(localStorage.getItem('dems_offline_v1')));
    const snapshot = await storage();
    expect(snapshot.events.length).toBeGreaterThan(0);
    expect(Object.keys(snapshot.events[0]).sort()).toEqual(['endDate', 'startDate', 'status', 'title']);
    const title = snapshot.events[0].title;
    try {
        await context.setOffline(true);
        await expect(page.locator('#community-app-dialog')).toContainText(title);
        await page.reload();
        await expect(page.locator('#offline-list')).toContainText(title);
        await expect(page.getByRole('heading', { name: 'Meine Termine · Offline' })).toBeVisible();
        await expect(page.locator('button, input, form')).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const keys = await page.evaluate(async () => (await (await caches.open((await caches.keys()).find(key => key.startsWith('dems-public-')))).keys())
            .map(request => new URL(request.url).pathname));
        expect(keys.join(' ')).not.toMatch(/api|auth|admin|profile|calendar/);
        expect(keys).toContain('/offline.html');
        await context.setOffline(false);
        await expect(page.locator('#profile-section')).toBeVisible();
        await expect(save).toBeChecked();
        await save.uncheck();
        expect(await storage()).toBeNull();
        await save.check();
        await expect(page.locator('#community-app-status')).toContainText('Gespeichert bis');
        await loginAs(page, 'raider');
        expect(await storage()).toBeNull();
        await context.setOffline(true);
        await expect(page.locator('#community-app-dialog')).toContainText('keine aktuellen Termine');
        await expect(page.locator('#community-app-list')).not.toContainText(title);
    } finally { await context.setOffline(false); }
    expect(errors).toEqual([]);
});

test('blocked storage keeps online access and installation is offered on a browser prompt', async ({ page }) => {
    const errors = watchErrors(page);
    await page.addInitScript(() => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (key === 'dems_offline_v1') {
                window.offlineSaveBlocked = true;
                throw new DOMException('blocked', 'SecurityError');
            }
            return original.call(this, key, value);
        };
    });
    await loginAs(page, 'member');
    await navigate(page, 'profile');
    // Saving can fail and roll back before Playwright checks the state of the checkbox.
    await page.locator('#community-app-save').click();
    await page.waitForFunction(() => window.offlineSaveBlocked);
    await expect(page.locator('#community-app-save')).not.toBeChecked();
    await expect(page.locator('#community-app-save')).toBeEnabled();
    await expect(page.locator('#community-app-status')).toContainText('keine Kopie gespeichert');
    await expect(page.locator('#profile-section')).toBeVisible();
    await expect(page.locator('#community-app-install')).toBeHidden();
    await page.evaluate(() => {
        const event = new Event('beforeinstallprompt', { cancelable: true });
        event.prompt = () => { document.documentElement.dataset.installed = 'yes'; };
        window.dispatchEvent(event);
    });
    await page.locator('#community-app-install').click();
    await expect(page.locator('html')).toHaveAttribute('data-installed', 'yes');
    expect(errors).toEqual([]);
});

test('a waiting service worker offers a user-initiated update and keeps an edited profile intact', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    await navigate(page, 'profile');
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.locator('#community-edit').press('Enter');
    const draft = page.locator('#community-description');
    await draft.fill('Dieser Profilentwurf ist noch offen.');
    const update = page.locator('#community-app-update');
    await expect(update).toBeHidden();
    // A changed script URL triggers an actual install and waiting state in Chromium.
    await page.evaluate(() => navigator.serviceWorker.register('/service-worker.js?revision=next', {
        scope: '/', updateViaCache: 'none'
    }).then(() => undefined));
    await expect(update).toBeVisible();
    await expect(draft).toHaveValue('Dieser Profilentwurf ist noch offen.');
    await update.press('Enter');
    await expect(update).toBeHidden();
    await page.waitForFunction(() => navigator.serviceWorker.controller.scriptURL.endsWith('?revision=next'));
    await expect(draft).toHaveValue('Dieser Profilentwurf ist noch offen.');
    expect(errors).toEqual([]);
});

test('expired snapshots disappear and a remote sign-out clears saved dates when the session is checked', async ({ page, browser, baseURL }) => {
    const other = await browser.newContext({ baseURL });
    try {
        await loginAs(page, 'raider');
        await navigate(page, 'profile');
        const save = page.locator('#community-app-save');
        await save.check();
        await expect(page.locator('#community-app-status')).toContainText('Gespeichert bis');
        const saved = () => page.evaluate(() => localStorage.getItem('dems_offline_v1'));
        const { reference } = JSON.parse(await saved());
        await page.evaluate(() => {
            const key = 'dems_offline_v1';
            const data = JSON.parse(localStorage.getItem(key));
            data.asOf = new Date(Date.now() - 3600000).toISOString();
            data.expiresAt = new Date(Date.now() - 1000).toISOString();
            localStorage.setItem(key, JSON.stringify(data));
            window.dispatchEvent(new StorageEvent('storage', { key }));
        });
        await expect(save).not.toBeChecked();
        expect(await saved()).toBeNull();
        await save.check();
        await expect(page.locator('#community-app-status')).toContainText('Gespeichert bis');
        await other.request.get('/auth/dev-login/raider');
        const { token } = await (await other.request.get('/api/csrf-token')).json();
        const response = await other.request.delete('/api/user/sessions/' + reference, { headers: { 'X-CSRF-TOKEN': token } });
        expect(response.status()).toBe(200);
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(page).toHaveURL(/\/$/);
        expect(await saved()).toBeNull();
    } finally { await other.close(); }
});
