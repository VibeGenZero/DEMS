/**
 * Dev panel (docs/superpowers/specs/2026-12-16-dev-panel-design.md): the
 * mock-mode toolbox opens from its button and Ctrl+Shift+D and shows every
 * tool at once. Tests that change server state (simulated outage, planned
 * maintenance) live in e2e/devPanelState.spec.js, which runs after all others.
 */
const { test, expect } = require('@playwright/test');
const { watchErrors, loginAs, waitForDialog } = require('./helpers');
const { releases } = require('../updates.json');

async function openPanel(page) {
    await page.locator('#dev-panel-button').click();
    return waitForDialog(page, '#dev-panel');
}

test('the dev panel opens from the button and the shortcut with every tile', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    for (const tile of ['persona', 'jump', 'tools', 'state']) {
        await expect(panel.locator(`#dev-tile-${tile}`)).toBeVisible();
    }
    await expect(panel.locator('#dev-tile-state pre')).toContainText('"username"');
    await page.screenshot({ path: testInfo.outputPath('dev-panel.png') });

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await page.keyboard.press('Control+Shift+D');
    await waitForDialog(page, '#dev-panel');
    expect(errors).toEqual([]);
});

test('the persona tile switches the user', async ({ page }) => {
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    const before = await page.locator('#user-name').textContent();
    await panel.locator('#dev-tile-persona a[href="/auth/dev-login/raider"]').click();
    await expect(page.locator('#user-name')).not.toHaveText(before);
});

test('the jump tile opens a section', async ({ page }) => {
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    await panel.locator('#dev-tile-jump [data-hash="#profile"]').click();
    await expect(panel).toBeHidden();
    await expect(page.locator('#profile-section')).toBeVisible();
});

test('the release tile names the newest release and its action opens the page', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    const tile = panel.locator('#dev-tile-release');
    await expect(tile.locator('.dev-tile-title')).toContainText(`Neu in ${releases[0].version}`);
    await expect(tile).not.toContainText('Keine Dev-Aktionen hinterlegt');
    const open = tile.locator('[data-click="devOpenHash"]').first();
    const hash = await open.getAttribute('data-hash');
    await open.click();
    await expect(panel).toBeHidden();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(hash);
    expect(errors).toEqual([]);
});

test('the css picker names the element and its tokens', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    const tile = panel.locator('#dev-tile-picker');
    await tile.locator('[data-click="devPick"]').click();
    await expect(panel).toBeHidden();
    // The picker takes the innermost element under the pointer: the name inside the brand link
    const brand = page.locator('#nav-brand-name');
    await brand.click();
    await expect(panel).toBeVisible();
    await expect(tile.locator('.dev-pick-selector')).toHaveText('#nav-brand-name');
    await expect(tile.locator('.dev-pick-token').first()).toContainText('--');

    await tile.locator('#dev-pick-style').fill('opacity: 0.5');
    await tile.locator('[data-click="devPickApply"]').click();
    expect(await brand.evaluate(element => getComputedStyle(element).opacity)).toBe('0.5');
    await tile.locator('[data-click="devPickReset"]').click();
    expect(await brand.evaluate(element => getComputedStyle(element).opacity)).toBe('1');
    // Picking did not follow the link: the page is still the event overview
    await expect(page.locator('#events-section')).toBeVisible();
    expect(errors).toEqual([]);
});

test('Escape cancels picking and brings the panel back', async ({ page }) => {
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    await panel.locator('#dev-tile-picker [data-click="devPick"]').click();
    await expect(panel).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(panel).toBeVisible();
    await expect(page.locator('.dev-pick-outline')).toHaveCount(0);
});

async function runInConsole(page, code) {
    const frame = page.frameLocator('#dev-tile-console iframe');
    // The console script marks the page once its listeners are in place
    await expect(frame.locator('body[data-ready="true"]')).toHaveCount(1);
    const input = frame.locator('#dev-console-input');
    await input.fill(code);
    await input.press('Enter');
    return frame.locator('#dev-console-output li.dev-console-result').last();
}

test('the console runs code against the app', async ({ page }) => {
    const errors = watchErrors(page);
    await loginAs(page, 'member');
    await openPanel(page);
    await expect(await runInConsole(page, '1+1')).toHaveText('2');
    const username = await page.evaluate(() => window.dems.state.currentUser.username);
    await expect(await runInConsole(page, 'dems.state.currentUser.username')).toHaveText(JSON.stringify(username));
    await expect(await runInConsole(page, 'await Promise.resolve(41) + 1')).toHaveText('42');
    await expect(await runInConsole(page, '$("#user-name")')).toContainText('<span#user-name');
    expect(errors).toEqual([]);
});

test('the console survives errors and cycles', async ({ page }) => {
    await loginAs(page, 'member');
    await openPanel(page);
    await expect(await runInConsole(page, "throw new Error('kaputt')")).toHaveText('Error: kaputt');
    await expect(await runInConsole(page, "Promise.reject(new Error('weg'))")).toHaveText('Error: weg');
    await expect(await runInConsole(page, '(() => { const a = {}; a.a = a; return a; })()')).toContainText('[Zirkulär]');
    await expect(await runInConsole(page, '2*3')).toHaveText('6');
    await expect(await runInConsole(page, 'const x = 5; x * 2')).toHaveText('10');
});

test('the API tester sends and the request log records', async ({ page }) => {
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    const api = panel.locator('#dev-tile-api');
    await api.locator('#dev-api-method').selectOption('GET');
    await api.locator('#dev-api-path').fill('/api/events');
    await api.locator('[data-click="devApiSend"]').click();
    await expect(api.locator('.dev-api-status')).toContainText('200');
    await expect(panel.locator('#dev-tile-requests')).toContainText('GET /api/events');

    await api.locator('#dev-api-method').selectOption('POST');
    await api.locator('#dev-api-body').fill('{kaputt');
    await api.locator('[data-click="devApiSend"]').click();
    await expect(api.locator('.dev-api-status')).toHaveText('Ungültiges JSON im Body.');
});

test('the API tester refuses a body on GET and reports send errors in the tile', async ({ page }) => {
    await loginAs(page, 'member');
    const panel = await openPanel(page);
    const api = panel.locator('#dev-tile-api');
    await api.locator('#dev-api-method').selectOption('GET');
    await api.locator('#dev-api-body').fill('{"a": 1}');
    await api.locator('[data-click="devApiSend"]').click();
    await expect(api.locator('.dev-api-status')).toHaveText('GET-Anfragen haben keinen Body.');

    await api.locator('#dev-api-method').selectOption('POST');
    await page.route('**/api/dev/state', route => route.abort());
    await api.locator('#dev-api-path').fill('/api/dev/state');
    await api.locator('[data-click="devApiSend"]').click();
    await expect(api.locator('.dev-api-status')).toContainText('Fehler:');
});

test('a click right after opening still reaches the panel action', async ({ page }) => {
    await loginAs(page, 'member');
    // Open and close once, so the tiles exist when the dialog opens again
    const panel = await openPanel(page);
    await expect(panel.locator('#dev-tile-jump [data-hash="#profile"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#dev-panel')).toBeHidden();
    // Click the jump button while the dialog still fades in (Playwright's own click would wait for it)
    const clickedWhileOpening = await page.evaluate(() => {
        document.getElementById('dev-panel-button').click();
        const modal = window.bootstrap.Modal.getInstance(document.getElementById('dev-panel'));
        const transitioning = modal._isTransitioning;
        document.querySelector('#dev-tile-jump [data-hash="#profile"]').click();
        return transitioning;
    });
    expect(clickedWhileOpening).toBe(true);
    await expect(page.locator('#profile-section')).toBeVisible();
    await expect(page.locator('#dev-panel')).toBeHidden();
});

test('the console keeps its output when the panel is closed and opened again', async ({ page }) => {
    await loginAs(page, 'member');
    await openPanel(page);
    await expect(await runInConsole(page, '20+22')).toHaveText('42');
    await page.locator('#dev-panel .btn-close').click();
    await expect(page.locator('#dev-panel')).toBeHidden();
    await openPanel(page);
    const frame = page.frameLocator('#dev-tile-console iframe');
    await expect(frame.locator('#dev-console-output li.dev-console-result').last()).toHaveText('42');
});
