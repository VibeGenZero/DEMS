/** Release matrix. Use the real mock APIs and separate authenticated contexts for each row. */
const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');
const { ROLE_ID } = require('../dev/mockGuild');

const access = '/api/admin/permission-roles';
const roles = ['guest', 'newbie', 'member', 'raider', 'delegated', 'admin'];

async function grantEditor(context) {
    await context.request.get('/auth/dev-login/admin');
    const read = async () => (await context.request.get(access)).json();
    const previous = await read();
    const { token } = await (await context.request.get('/api/csrf-token')).json();
    const set = async roles => {
        const data = { version: (await read()).version, roles };
        const response = await context.request.put(access, { headers: { 'X-CSRF-TOKEN': token }, data });
        expect(response.status()).toBe(200);
    };
    await set([{ name: 'Webredaktion', permissions: ['site.edit'], discordRoleIds: [ROLE_ID.MEMBER] }]);
    return () => set(previous.roles);
}

async function aboveFixedBars(locator) {
    await locator.focus();
    await expect(locator).toBeFocused();
    await expect(locator).toBeInViewport();
    await expect.poll(() => locator.evaluate(el => {
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return hit === el || el.contains(hit);
    })).toBe(true);
}

for (const role of roles) {
    test('release access and responsive controls for ' + role, async ({ page, browser, baseURL }) => {
        const errors = watchErrors(page);
        const operator = await browser.newContext({ baseURL });
        let restore;
        try {
            if (role === 'delegated') restore = await grantEditor(operator);
            await page.addInitScript(() => {
                window.blockedByPolicy = [];
                document.addEventListener('securitypolicyviolation', event => window.blockedByPolicy.push(event.violatedDirective));
            });
            await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
            await page.setViewportSize({ width: 768, height: 940 });
            const api = page.request;
            const publicPage = await api.get('/');
            expect(await publicPage.text()).not.toContain('dev-event-open');
            const site = await (await api.get('/api/site')).json();
            expect(JSON.stringify(site)).not.toMatch(/privacyAcceptedVersion|checkinCode|aiNotes|discordRoleIds|userId|sessionRef|updatedBy/);
            if (role === 'guest') {
                await page.goto('/#event/dev-event-open');
                await expect(page.locator('#login-section')).toBeVisible();
                await expect(page.locator('#event-detail-section')).toBeHidden();
            } else {
                await loginAs(page, role === 'delegated' ? 'member' : role);
                const account = await (await api.get('/auth/me')).json();
                expect(account.isAdmin).toBe(role === 'admin');
                if (role === 'delegated') expect(account.permissions).toEqual(['site.edit']);
                await page.locator('#mobile-navigation [href="#home"]').press('Enter');
                await expect(page.locator('#home-content [data-widget]').first()).toBeVisible();
                await expect(page.locator('#home-title')).toBeFocused();
            }
            const status = (editor = false) => role === 'guest' ? 401 : (role === 'admin' || (editor && role === 'delegated')) ? 200 : 403;
            expect((await api.get(access)).status()).toBe(status());
            expect((await api.get('/api/site/editor/draft')).status()).toBe(status(true));
            const event = await api.get('/api/events/dev-event-open');
            expect(event.status()).toBe(role === 'guest' ? 401 : 200);
            const eventBody = await event.text();
            expect(eventBody).not.toContain('checkinCode');
            if (role !== 'admin') expect(eventBody).not.toContain('aiNotes');
            for (const width of [375, 768, 1440]) {
                await page.setViewportSize({ width, height: 940 });
                for (const colorScheme of ['light', 'dark']) {
                    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', colorScheme);
                    const action = role === 'guest' ? page.locator('#login-section a[href="/auth/discord"]').first()
                        : page.locator('#home-section a[href="#events"]').first();
                    await aboveFixedBars(action);
                    expect(await page.evaluate(() => [document.documentElement, document.body].every(el =>
                        el.scrollWidth <= el.clientWidth + 1)), role + ' ' + width + ' ' + colorScheme).toBe(true);
                }
            }
            expect(await page.evaluate(() => window.blockedByPolicy)).toEqual([]);
            expect(errors).toEqual([]);
        } finally {
            if (restore) await restore();
            await operator.close();
        }
    });
}

test('429, 403 and an unavailable plugin list leave a keyboard path back to a live dashboard', async ({ page }) => {
    const errors = watchErrors(page);
    let attempts = 0;
    await page.route('**/api/plugins', route => route.fulfill({ status: 503, json: { error: 'Wartung' } }));
    await page.route('**/api/user/dashboard', route => {
        const status = [429, 403][attempts++];
        return status ? route.fulfill({ status, json: { error: 'Not for display' } }) : route.continue();
    });
    await page.setViewportSize({ width: 768, height: 960 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loginAs(page, 'member');
    await page.locator('#mobile-navigation [href="#home"]').press('Enter');
    const content = page.locator('#home-content');
    const retry = content.getByRole('button', { name: 'Wiederholen' });
    for (const text of ['Zu viele Anfragen', 'keinen Zugriff']) {
        await expect(content.getByRole('alert')).toContainText(text);
        await expect(content).not.toContainText('Not for display');
        await aboveFixedBars(retry);
        await page.keyboard.press('Enter');
    }
    await expect(content.locator('[data-widget="week"]')).toBeVisible();
    await expect(page.locator('#home-title')).toBeFocused();
    expect(attempts).toBe(3);
    await expect(page.locator('#nav-plugins-group')).toHaveCount(0);
    expect(errors).toEqual([]);
});
