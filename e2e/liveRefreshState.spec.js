const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

async function write(api, method, url, data) {
    const { token } = await (await api.get('/api/csrf-token')).json();
    const response = await api.fetch(url, { method, headers: { 'X-CSRF-TOKEN': token }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
}

async function resume(page, path) {
    const result = page.waitForResponse(response => response.url().endsWith(path));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    return result;
}

for (const [width, colorScheme] of [[375, 'light'], [1440, 'dark']]) {
    test('a second session changes the count without losing keyboard input at ' + width, async ({ page, browser, baseURL }) => {
        const errors = watchErrors(page);
        await page.setViewportSize({ width, height: 860 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        const admin = await browser.newContext({ baseURL });
        const second = await admin.newPage();
        await loginAs(second, 'admin');
        const { id } = await write(second.request, 'POST', '/api/admin/events', {
            title: 'Gemeinsamer Testtermin', status: 'active', startDate: new Date(Date.now() + 86400000).toISOString(),
            approvalMode: 'instant', accessMode: 'open', maxParticipants: 1,
            formFields: [{ label: 'Ingame-Name', type: 'text', required: true }]
        });
        try {
            await loginAs(page, 'member');
            const card = page.locator('#events-grid [data-event-id="' + id + '"]');
            await card.press('Enter');
            const input = page.locator('#form-field-0');
            await input.fill('Mein Entwurf');
            await input.press('ArrowLeft');
            const position = await input.evaluate(el => [el.selectionStart, scrollY]);
            await write(second.request, 'POST', '/api/events/' + id + '/register', { formAnswers: { 'Ingame-Name': 'Spieler' } });
            const path = '/api/events/live?id=' + id;
            expect((await resume(page, path)).status()).toBe(200);
            await expect(page.locator('#sidebar-capacity-content')).toContainText('Ausgebucht');
            await expect(input).toHaveValue('Mein Entwurf');
            await expect(input).toBeFocused();
            expect(await input.evaluate(el => [el.selectionStart, scrollY])).toEqual(position);
            expect((await resume(page, path)).status()).toBe(304);
            await page.evaluate(() => { location.hash = '#events'; });
            await expect(card).toContainText('Ausgebucht');
            await card.focus();
            await write(second.request, 'DELETE', '/api/events/' + id + '/register');
            await resume(page, '/api/events/live');
            await expect(card).not.toContainText('Ausgebucht');
            await expect(card).toBeFocused();
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            expect(errors).toEqual([]);
        } finally {
            await write(second.request, 'DELETE', '/api/admin/events/' + id);
            await admin.close();
        }
    });
}

test('round refresh keeps the game filter focused and pauses outside the board', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    await page.goto('/#p/spielesuche');
    const filter = page.locator('#sg-filter');
    await filter.fill('Minecraft');
    const game = page.locator('#sg-games article[data-game="dev-game-minecraft"]');
    await expect(game).toBeVisible();
    const path = '/api/plugins/spielesuche/board';
    await page.route('**' + path, async route => {
        const response = await route.fetch();
        const data = await response.json();
        data.games = [];
        await route.fulfill({ json: data });
    });
    await resume(page, path);
    await expect(game).toHaveCount(0);
    await expect(filter).toBeFocused();
    await expect(filter).toHaveValue('Minecraft');
    expect(errors).toEqual([]);
});
