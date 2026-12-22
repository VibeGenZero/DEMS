const { test, expect } = require('@playwright/test');
const { loginAs, navigate, waitForDialog, watchErrors } = require('./helpers');

async function openProfile(page) {
    await navigate(page, 'profile');
    await expect(page.locator('#community-edit')).toBeEnabled();
    await page.locator('#community-edit').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#community-description')).toBeFocused();
}

async function write(api, method, url, data) {
    const { token } = await (await api.get('/api/csrf-token')).json();
    const res = await api.fetch(url, { method, headers: { 'X-CSRF-TOKEN': token }, data });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
}

test('directory shows only an opted-in member, hides private games and forgets a withdrawn profile', async ({ page, browser, baseURL }) => {
    const errors = watchErrors(page);
    const visitor = await browser.newContext({ baseURL });
    const api = visitor.request;
    await api.get('/auth/dev-login/member');
    await loginAs(page, 'admin');
    const activate = enabled => write(page.request, 'PUT', '/api/admin/directory', { enabled });
    const update = data => write(api, 'PUT', '/api/user/profile', data);
    try {
        await activate(false);
        await navigate(page, 'profile');
        await page.locator('#profile-section a[href="#directory"]').click();
        const button = page.getByRole('button', { name: 'Verzeichnis aktivieren' });
        await button.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#directory-query')).toBeFocused();
        await update({ directory: true, interests: ['Taktik'], games: ['Geheim'], platforms: ['PC'],
            visibility: { interests: 'members', games: 'private', platforms: 'members' } });
        for (const width of [375, 1440]) {
            for (const colorScheme of ['light', 'dark']) {
                await page.setViewportSize({ width, height: 900 });
                await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                await page.locator('#directory-query').fill('Geheim');
                await page.locator('#directory-search').click();
                await expect(page.locator('#directory-results')).toContainText('Keine Treffer');
                await page.locator('#directory-query').fill('Taktik');
                await page.locator('#directory-platform').fill('PC');
                await page.locator('#directory-search').click();
                const link = page.locator('#directory-results a[href^="#directory/"]').first();
                await link.focus();
                await page.keyboard.press('Enter');
                await expect(page.locator('#directory-root')).toContainText('Taktik');
                await expect(page.locator('#directory-root')).not.toContainText('Geheim');
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
                await page.locator('#directory-root a[href="#directory"]').click();
            }
        }
        await page.locator('#directory-results a[href^="#directory/"]').first().click();
        await update({ directory: false });
        await page.reload();
        await expect(page.locator('#directory-root')).toContainText('Profil nicht gefunden');
        expect(errors).toEqual([]);
    } finally {
        await update({ directory: false, interests: [], platforms: [], games: [],
            visibility: { interests: 'private', platforms: 'private' } });
        await activate(false);
        await visitor.close();
    }
});

test('members request, confirm and end a contact, losing contact-only details', async ({ page, browser, baseURL }) => {
    const errors = watchErrors(page);
    const recipient = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const target = await recipient.newPage();
    const targetErrors = watchErrors(target);
    const operator = await browser.newContext({ baseURL });
    await operator.request.get('/auth/dev-login/admin');
    const activate = enabled => write(operator.request, 'PUT', '/api/admin/directory', { enabled });
    await activate(true);
    await page.setViewportSize({ width: 375, height: 900 });
    try {
        await loginAs(page, 'member');
        await loginAs(target, 'raider');
        for (const p of [page, target]) {
            await openProfile(p);
            await p.locator('#community-directory').check();
            await p.locator('#community-contacts').check();
            await p.locator('#community-playTimes').fill('Private Runde');
            await p.locator('#community-share-playTimes').selectOption('contacts');
            await p.locator('#community-save').click();
            await expect(p.locator('#community-edit')).toBeFocused();
        }
        await page.locator('#profile-section a[href="#directory"]').click();
        await page.getByRole('link', { name: 'Profil von Lena ansehen' }).click();
        const card = page.locator('#directory-root');
        await expect(card).not.toContainText('Private Runde');
        const request = page.getByRole('button', { name: 'Kontakt anfragen' });
        await request.focus();
        await page.keyboard.press('Enter');
        await expect(card).toContainText('Zurückziehen');
        await target.locator('#profile-section a[href="#directory"]').click();
        await target.getByRole('button', { name: 'Annehmen' }).click();
        await expect(target.locator('#directory-contacts')).toContainText('Entfernen');
        await page.reload();
        await expect(card).toContainText('Private Runde');
        for (const p of [page, target]) {
            expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        }
        await card.getByRole('button', { name: 'Entfernen' }).click();
        await expect(request).toBeVisible();
        await expect(card).not.toContainText('Private Runde');
        expect([...errors, ...targetErrors]).toEqual([]);
    } finally {
        for (const p of [page, target]) await write(p.request, 'PUT', '/api/user/profile', { directory: false, playTimes: '', visibility: { playTimes: 'private' } });
        await activate(false);
        await recipient.close();
        await operator.close();
    }
});

test('group invitations, leadership handover and departure remain member-only', async ({ browser, page, baseURL }) => {
    const errors = watchErrors(page);
    const receiver = await browser.newContext({ baseURL, viewport: { width: 375, height: 900 }, colorScheme: 'dark' });
    const target = await receiver.newPage();
    const targetErrors = watchErrors(target);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await loginAs(page, 'admin');
    await loginAs(target, 'member');
    const activate = enabled => write(page.request, 'PUT', '/api/admin/directory', { enabled });
    const join = (api, directory) => write(api, 'PUT', '/api/user/profile', { directory, acceptContacts: directory });
    try {
        await activate(true);
        await join(page.request, true);
        const { publicId } = await join(target.request, true);
        const request = await write(page.request, 'POST', '/api/user/contacts', { publicId });
        await write(target.request, 'PUT', '/api/user/contacts/' + request.id, { action: 'accept' });
        await navigate(page, 'profile');
        await page.locator('#profile-section a[href="#groups"]').click();
        await page.locator('#group-new').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#group-name')).toBeFocused();
        await page.locator('#group-name').fill('Nachteulen');
        await page.locator('#group-description').fill('Interne Runde');
        await page.locator('#group-save').click();
        await page.locator('#group-contact').selectOption({ label: 'Tom' });
        await page.locator('#group-invite').click();
        await expect(page.locator('#groups-root')).toContainText('Einladung zurückziehen');
        await navigate(target, 'profile');
        await target.locator('#profile-section a[href="#groups"]').click();
        await expect(target.locator('#groups-root')).not.toContainText('Interne Runde');
        await target.getByRole('button', { name: 'Annehmen' }).click();
        await expect(target.locator('#groups-root')).toContainText('Interne Runde');
        for (const p of [target, page]) {
            for (const colorScheme of ['light', 'dark']) {
                await p.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
            }
        }
        await page.reload();
        await page.getByRole('button', { name: 'Leitung übergeben' }).click();
        await waitForDialog(page, '#confirmModal');
        await page.locator('#confirm-modal-ok').click();
        await page.getByRole('button', { name: 'Gruppe verlassen' }).click();
        await expect(page.locator('#groups-root')).not.toContainText('Interne Runde');
        await target.reload();
        await target.getByRole('button', { name: 'Gruppe auflösen' }).click();
        await waitForDialog(target, '#confirmModal');
        await target.locator('#confirm-modal-ok').click();
        await expect(target.locator('#group-new')).toBeVisible();
        expect([...errors, ...targetErrors]).toEqual([]);
    } finally {
        await join(page.request, false);
        await join(target.request, false);
        await activate(false);
        await receiver.close();
    }
});

for (const width of [375, 1440]) {
    for (const colorScheme of ['light', 'dark']) {
        test(`community profile preview, consent and withdrawal at ${width} in ${colorScheme}`, async ({ page }) => {
            const errors = watchErrors(page);
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
            await loginAs(page, 'member');
            await openProfile(page);
            const description = page.locator('#community-description');
            const preview = page.locator('#community-preview');
            const visibility = page.locator('#community-share-description');
            await description.fill('Nur mit Zustimmung');
            await page.locator('#community-preview-action').click();
            await expect(preview).toBeFocused();
            await expect(preview).not.toContainText('Nur mit Zustimmung');
            await visibility.selectOption('members');
            await page.locator('#community-preview-action').click();
            await expect(preview).toContainText('Nur mit Zustimmung');
            await page.locator('#community-save').click();
            await expect(page.locator('#community-edit')).toBeFocused();
            await page.reload();
            await openProfile(page);
            await expect(description).toHaveValue('Nur mit Zustimmung');
            await visibility.selectOption('private');
            await description.fill('');
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
            await page.locator('#community-save').click();
            await expect(page.locator('#community-edit')).toBeFocused();
            expect(errors).toEqual([]);
        });
    }
}
