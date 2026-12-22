const { test, expect } = require('@playwright/test');
const { loginAs, navigate, waitForDialog, watchErrors } = require('./helpers');

async function openRoles(page) {
    await loginAs(page, 'admin');
    await navigate(page, 'system');
    const category = page.locator('#system-nav a[href="#system/roles"]');
    await category.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#system-panel-roles-title')).toBeFocused();
    await expect(page.locator('#roles-template')).toBeVisible();
}

for (const colorScheme of ['light', 'dark']) {
    test(`role templates and preview are keyboard accessible in ${colorScheme} mode`, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        await page.setViewportSize(isMobile ? { width: 375, height: 844 } : { width: 1440, height: 900 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await openRoles(page);
        const editor = page.locator('#roles-editor');
        const add = editor.getByRole('button', { name: 'Rolle hinzufügen' });
        for (const [template, discord] of [['Redakteur', 'VIP'], ['Designer', 'Moderator']]) {
            await page.locator('#roles-template').selectOption({ label: template });
            await add.focus();
            await page.keyboard.press('Enter');
            const row = editor.locator('.role-matrix-row').last();
            await expect(row.getByRole('textbox')).toBeFocused();
            await row.getByRole('combobox').selectOption({ label: discord });
            await expect(row.getByRole('combobox')).toBeFocused();
        }
        const preview = page.locator('#roles-effective');
        await expect(preview).toContainText('Neuigkeiten bearbeiten');
        await expect(preview).toContainText('Website gestalten');
        const vip = editor.getByRole('checkbox', { name: 'VIP', exact: true });
        await vip.focus();
        await page.keyboard.press('Space');
        await expect(vip).toBeFocused();
        await expect(preview).not.toContainText('Neuigkeiten bearbeiten');
        await expect(preview).toContainText('Website gestalten');
        await page.keyboard.press('Space');
        await editor.locator('.role-matrix-row').last().getByRole('checkbox', { name: 'Spiele verwalten' }).check();
        await expect(preview).toContainText('Spiele verwalten');
        await page.locator('#system-panel-roles-title').scrollIntoViewIfNeeded();
        const category = page.locator('#system-nav a[aria-current="page"]');
        expect(await category.evaluate(item => {
            const nav = item.parentElement.getBoundingClientRect();
            const bounds = item.getBoundingClientRect();
            return bounds.left >= nav.left && bounds.right <= nav.right;
        })).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(errors).toEqual([]);
    });
}

test('assigning the final available Discord role keeps keyboard access to undo it', async ({ page }) => {
    const errors = watchErrors(page);
    await page.route('**/api/admin/permission-roles', async route => {
        const response = await route.fetch();
        const config = await response.json();
        await route.fulfill({ response, json: { ...config, discordRoles: config.discordRoles.slice(0, 1) } });
    });
    await openRoles(page);
    await page.getByRole('button', { name: 'Rolle hinzufügen' }).press('Enter');
    const row = page.locator('#roles-editor .role-matrix-row').last();
    const select = row.getByRole('combobox');
    await select.selectOption({ index: 1 });
    await expect(select).toBeDisabled();
    await expect(row.getByRole('button', { name: /Zuordnung entfernen/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(select).toBeFocused();
    expect(errors).toEqual([]);
});

test('a custom role needs a name and a current version before it can be saved', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    await page.setViewportSize(isMobile ? { width: 375, height: 844 } : { width: 1440, height: 900 });
    await openRoles(page);
    const editor = page.locator('#roles-editor');
    const save = page.locator('#roles-save');
    await editor.getByRole('button', { name: 'Rolle hinzufügen' }).click();
    await save.click();
    const name = editor.getByRole('textbox').last();
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await name.fill(isMobile ? 'Spielleitung' : 'Turnierleitung');
    await editor.locator('.role-matrix-row').last().getByRole('checkbox', { name: 'Events verwalten' }).check();
    if (isMobile) {
        // The two projects share one DB. Send a conflicting version from mobile so only the desktop test writes.
        await page.route('**/api/admin/permission-roles', route => {
            const request = route.request();
            if (request.method() !== 'PUT') return route.continue();
            return route.continue({ postData: JSON.stringify({ ...request.postDataJSON(), version: 999999 }) });
        });
        await save.click();
        await expect(page.getByText('Die Rollen wurden inzwischen geändert.', { exact: false })).toBeVisible();
        await expect(name).toHaveValue('Spielleitung');
        await expect(save).toBeEnabled();
        await editor.getByRole('button', { name: 'Neu laden' }).click();
        await waitForDialog(page, '#confirmModal');
        await page.locator('#confirm-modal-ok').click();
        await expect(editor.locator('#roles-template')).toBeVisible();
        await expect(page.locator('#system-nav-dot-roles')).toBeHidden();
        expect(await editor.getByRole('textbox').evaluateAll(fields => fields.map(field => field.value))).not.toContain('Spielleitung');
        expect(errors).toEqual([]);
        return;
    }
    await save.click();
    await expect(page.locator('#system-nav-dot-roles')).toBeHidden();
    await page.reload();
    await expect(name).toHaveValue('Turnierleitung');
    const row = editor.locator('.role-matrix-row').last();
    await expect(row.getByRole('checkbox', { name: 'Events verwalten' })).toBeChecked();
    await row.getByRole('button', { name: 'Entfernen', exact: true }).click();
    await save.click();
    await expect(page.locator('#system-nav-dot-roles')).toBeHidden();
    await expect(editor.getByText('Noch keine Rollen')).toBeVisible();
    expect(errors).toEqual([]);
});
