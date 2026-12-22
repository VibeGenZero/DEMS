const { test, expect } = require('@playwright/test');
const { loginAs, navigate, watchErrors } = require('./helpers');

async function fakePush(page, decision) {
    await page.addInitScript(choice => {
        let permission = 'default';
        let subscription = null;
        window.pushPrompts = 0;
        window.pushChecks = 0;
        window.pushRevoked = 0;
        // Mobile WebKit exposes these interfaces only in certain app contexts.
        if (!window.Notification) window.Notification = class {};
        if (!window.PushManager) {
            window.PushManager = class {};
            Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { value: new PushManager() });
        }
        Object.defineProperty(Notification, 'permission', { get: () => permission });
        Notification.requestPermission = async () => {
            window.pushPrompts++;
            permission = choice;
            return choice;
        };
        PushManager.prototype.getSubscription = async () => {
            window.pushChecks++;
            return subscription;
        };
        PushManager.prototype.subscribe = async options => {
            if (permission !== 'granted' || !options.userVisibleOnly || options.applicationServerKey.byteLength !== 65) {
                throw new Error('Invalid opt-in');
            }
            const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
            const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
            const p256dh = encode(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)));
            const endpoint = 'https://fcm.googleapis.com/fcm/send/' + crypto.randomUUID();
            subscription = {
                options, endpoint,
                toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh, auth: encode(new Uint8Array(16)) } }),
                unsubscribe: async () => { subscription = null; window.pushRevoked++; return true; }
            };
            return subscription;
        };
    }, decision);
}

test('denied push permission leaves the inbox usable and never prompts on its own', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    await fakePush(page, 'denied');
    await page.setViewportSize({ width: isMobile ? 375 : 1440, height: 900 });
    await page.emulateMedia({ colorScheme: isMobile ? 'light' : 'dark' });
    await loginAs(page, 'member');
    await navigate(page, 'profile');
    const toggle = page.locator('#browser-push-toggle');
    await expect(toggle).toBeVisible({ timeout: 5000 });
    expect(await page.evaluate(() => window.pushPrompts)).toBe(0);
    expect(await page.evaluate(() => window.pushChecks)).toBe(0);
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#browser-push-status')).toContainText('blockiert');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator('#nav-inbox').click();
    await expect(page.getByRole('heading', { name: 'Posteingang', exact: true }).first()).toBeVisible();
    await navigate(page, 'profile');
    expect(await page.evaluate(() => window.pushPrompts)).toBe(1);
    expect(await page.evaluate(() => window.pushChecks)).toBe(0);
    expect(errors).toEqual([]);
});

test('push is activated only for this browser and can be revoked with the keyboard', async ({ page }) => {
    const errors = watchErrors(page);
    await fakePush(page, 'granted');
    await loginAs(page, 'raider');
    await navigate(page, 'profile');
    const toggle = page.locator('#browser-push-toggle');
    await expect(toggle).toBeVisible();
    expect(await page.evaluate(() => window.pushChecks)).toBe(0);
    // Pointer activation need not focus a button on WebKit. Verify keyboard focus survives both operations.
    await toggle.press('Enter');
    await expect(toggle).toHaveText('Push deaktivieren');
    expect(await page.evaluate(() => window.pushChecks)).toBe(1);
    await expect(toggle).toBeFocused();
    expect((await (await page.request.get('/api/user/push')).json()).active).toBe(true);
    await page.keyboard.press('Space');
    await expect(toggle).toHaveText('Push aktivieren');
    expect(await page.evaluate(() => window.pushRevoked)).toBe(1);
    expect((await (await page.request.get('/api/user/push')).json()).active).toBe(false);
    expect(errors).toEqual([]);
});
