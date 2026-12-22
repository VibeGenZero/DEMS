const { test, expect } = require('@playwright/test');
const { loginAs, waitForDialog, watchErrors } = require('./helpers');
const { CHANNEL_ID, ROLE_ID } = require('../dev/mockGuild');

async function write(api, path, data) {
    const { token } = await (await api.get('/api/csrf-token')).json();
    const response = await api.put('/api/admin/plugins/support-tickets/' + path, { headers: { 'X-CSRF-TOKEN': token }, data });
    expect(response.ok(), await response.text()).toBe(true);
}

async function matrix(page) {
    for (const width of [375, 1440]) {
        for (const colorScheme of ['light', 'dark']) {
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        }
    }
}

async function resume(page) {
    const response = page.waitForResponse(item => item.url().includes('/api/plugins/support-tickets/tickets/'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    return (await response).status();
}

test('private support protects drafts and notes and clears the reader on a role change', async ({ page, browser, baseURL }) => {
    const ownerContext = await browser.newContext({ baseURL });
    const teamContext = await browser.newContext({ baseURL });
    const owner = await ownerContext.newPage();
    const team = await teamContext.newPage();
    const errors = [watchErrors(owner), watchErrors(team)];
    await loginAs(page, 'admin');
    const config = (teamRole, teamChannel) => write(page.request, 'settings', { values: { teamRole, teamChannel } });
    await write(page.request, 'enabled', { enabled: true });
    try {
        await config(ROLE_ID.RAID_TEAM, CHANNEL_ID.MOD_INTERNAL);
        await loginAs(owner, 'member');
        await owner.goto('/#p/support-tickets');
        await owner.locator('#support-category').selectOption('technik');
        await owner.locator('#support-draft').fill('Meine private Frage <script>test</script>');
        await owner.getByRole('button', { name: 'Anfrage eröffnen' }).press('Enter');
        await expect(owner.locator('#support-history')).toContainText('Meine private Frage <script>test</script>');
        await expect(owner.locator('#support-history script')).toHaveCount(0);
        await expect(owner.locator('#support-title')).toBeFocused();
        await loginAs(team, 'raider');
        await team.goto('/#p/support-tickets');
        await team.locator('#support-list button').first().press('Enter');
        await team.getByRole('button', { name: 'Übernehmen' }).press('Enter');
        await expect(team.locator('#support-title')).toContainText('In Bearbeitung');
        await team.locator('#support-reply').fill('Nur für das Team');
        await team.locator('#support-note').press('Space');
        await team.getByRole('button', { name: 'Nachricht speichern' }).press('Enter');
        await expect(team.locator('#support-history')).toContainText('Nur für das Team');
        await owner.locator('#support-reply').fill('Mein neuer Entwurf');
        await team.locator('#support-reply').fill('Antwort für das Mitglied');
        await team.getByRole('button', { name: 'Nachricht speichern' }).press('Enter');
        await expect(team.locator('#support-history')).toContainText('Antwort für das Mitglied');
        expect(await resume(owner)).toBe(200);
        await expect(owner.locator('#support-history')).toContainText('Antwort für das Mitglied');
        await expect(owner.locator('#support-history')).not.toContainText('Nur für das Team');
        await expect(owner.locator('#support-reply')).toHaveValue('Mein neuer Entwurf');
        await expect(owner.locator('#support-reply')).toBeFocused();
        await matrix(owner);
        await matrix(team);
        const back = owner.getByRole('button', { name: 'Zurück zu den Anfragen' });
        await expect(back).toHaveClass(/btn-back/);
        await back.press('Enter');
        await waitForDialog(owner, '#confirmModal');
        await owner.getByRole('button', { name: 'Abbrechen' }).click();
        await expect(owner.locator('#confirmModal')).toBeHidden();
        await expect(owner.locator('#support-reply')).toBeFocused();
        await expect(owner.locator('#support-reply')).toHaveValue('Mein neuer Entwurf');
        await back.press('Enter');
        await waitForDialog(owner, '#confirmModal');
        await owner.locator('#confirm-modal-ok').click();
        await expect(owner.locator('#support-detail')).toBeHidden();
        await expect(owner.locator('#support-history')).toBeEmpty();
        await expect(owner.locator('#support-list button').first()).toBeFocused();
        await owner.keyboard.press('Enter');
        await expect(owner.locator('#support-title')).toBeFocused();
        await expect(owner.locator('#support-reply')).toHaveValue('');
        await owner.getByRole('button', { name: 'Anfrage schließen' }).press('Enter');
        await waitForDialog(owner, '#confirmModal');
        await owner.locator('#confirm-modal-ok').click();
        await expect(owner.locator('#support-title')).toContainText('Geschlossen');
        expect(await resume(team)).toBe(200);
        await team.getByRole('button', { name: 'Wieder öffnen' }).press('Enter');
        await expect(team.locator('#support-title')).toContainText('Offen');
        await config(ROLE_ID.MODERATOR, CHANNEL_ID.MOD_INTERNAL);
        expect(await resume(team)).toBe(404);
        await expect(team.locator('#support-history')).toBeEmpty();
        await expect(team.locator('#support-detail')).toBeHidden();
        expect(errors.flat()).toEqual([]);
    } finally {
        await write(page.request, 'enabled', { enabled: false });
        await config('', '');
        await ownerContext.close();
        await teamContext.close();
    }
});
