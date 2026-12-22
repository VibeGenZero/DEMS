const { test, expect } = require('@playwright/test');
const { loginAs, navigate, watchErrors } = require('./helpers');
const { ROLE_ID } = require('../dev/mockGuild');

test.describe('confirmed administrator access loss', () => {
    test.use({ serviceWorkers: 'block' });
    test('a dirty editor cannot cancel the forced reload or recreate a revoked draft', async ({ page }) => {
        await loginAs(page, 'admin');
        await page.goto('/#event-editor/new');
        await expect(page.locator('#wizard-preview-card .event-card')).toBeVisible();
        await page.locator('#event-title').fill('Vertraulicher Entwurf');
        await expect(page.locator('#event-editor-saved')).toBeVisible();
        const draft = () => page.evaluate(() => localStorage.getItem('dems_event_draft_new'));
        expect(await draft()).toContain('Vertraulicher Entwurf');
        const dialogs = [];
        page.on('dialog', async dialog => {
            dialogs.push(dialog.type());
            await dialog.dismiss();
        });
        await page.route('**/api/management/access', route => route.fulfill({ status: 403, json: { error: 'Kein Zugriff' } }));
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(page).toHaveURL(/#events$/);
        await expect.poll(draft).toBeNull();
        await expect(page.locator('#events-section')).toBeVisible();
        expect(dialogs).toEqual([]);
    });
});

test('links follow the editorial grant, and revocation also clears a page that is already open', async ({ browser, baseURL, page }) => {
    const staff = await browser.newPage({ baseURL });
    const adminErrors = watchErrors(page);
    const staffErrors = watchErrors(staff);
    await loginAs(page, 'admin');
    await navigate(page, 'admin');
    await page.locator('.admin-toolbar a[href="#management"]').click();
    await expect(page.locator('#management-nav a')).toHaveCount(7);
    await page.locator('#management-nav a[href="#management/system"]').click();
    await expect(page.locator('#management-content a[href="#system/roles"]')).toBeVisible();

    const url = '/api/admin/permission-roles';
    const original = await (await page.request.get(url)).json();
    const headers = { 'X-CSRF-TOKEN': (await (await page.request.get('/api/csrf-token')).json()).token };
    async function set(roles) {
        const { version } = await (await page.request.get(url)).json();
        const response = await page.request.put(url, { headers, data: { version, roles } });
        expect(response.status()).toBe(200);
    }
    try {
        await set([{ name: 'Redaktion', permissions: ['news.edit'], discordRoleIds: [ROLE_ID.MEMBER] }]);
        await loginAs(staff, 'member');
        await navigate(staff, 'management');
        const community = staff.locator('#management-nav a[href="#management/community"]');
        await expect(staff.locator('#management-nav a')).toHaveCount(2);
        await community.focus();
        await staff.keyboard.press('Enter');
        await expect(staff.locator('#management-heading')).toBeFocused();
        await expect(staff.locator('#management-content a[href="#community/editor"]')).toBeVisible();
        await expect(staff.locator('#management-section')).not.toContainText('System');
        for (const width of [375, 1440]) {
            for (const colorScheme of ['light', 'dark']) {
                await staff.setViewportSize({ width, height: 900 });
                await staff.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                expect(await staff.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            }
        }
        await staff.locator('#management-back').click();
        await expect(staff.locator('#management-heading')).toHaveText('Übersicht');
        await staff.evaluate(() => { location.hash = '#management/system'; });
        await expect(staff).toHaveURL(/#management$/);
        await staff.locator('#management-nav a[href="#management/community"]').click();
        await expect(staff.locator('#management-content')).toContainText('Redaktion');
        await set([]);
        await staff.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(staff).toHaveURL(/#events$/);
        await expect(staff.locator('#events-section')).toBeVisible();
        await expect(staff.locator('#management-content')).toBeEmpty();
        await expect(staff.locator('#nav-admin')).toBeHidden();
        expect([...adminErrors, ...staffErrors]).toEqual([]);
    } finally {
        await set(original.roles);
        await staff.close();
    }
});
