const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

async function visit(page, id, callback) {
    const errors = watchErrors(page);
    await loginAs(page, 'admin');
    const { token } = await (await page.request.get('/api/csrf-token')).json();
    const toggle = async enabled => {
        const response = await page.request.put('/api/admin/plugins/' + id + '/enabled', {
            headers: { 'X-CSRF-TOKEN': token }, data: { enabled }
        });
        expect(response.ok(), await response.text()).toBe(true);
    };
    await toggle(true);
    try {
        for (const width of [375, 1440]) {
            for (const colorScheme of ['light', 'dark']) {
                await page.setViewportSize({ width, height: 900 });
                await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
                await page.goto('/?viewport=' + width + '-' + colorScheme + '#p/' + id);
                await callback(width + '-' + colorScheme);
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            }
        }
        expect(errors).toEqual([]);
    } finally {
        await toggle(false);
    }
}
async function dates(page, prefix) {
    await page.locator('#' + prefix + '-start').fill('2021-01-10T09:00');
    await page.locator('#' + prefix + '-end').fill('2099-01-10T09:00');
}
test('challenge creation, keyboard progress and pause', async ({ page }) => {
    await visit(page, 'challenges', async suffix => {
        const title = 'Gemeinsam aktiv ' + suffix;
        await page.locator('#goal-title').fill(title);
        await page.locator('#goal-target').fill('7');
        await dates(page, 'goal');
        await page.locator('#goal-create').press('Enter');
        const row = page.locator('[data-goal]', { hasText: title });
        await expect(row.getByRole('progressbar')).toHaveAttribute('max', '7');
        const button = row.getByRole('button');
        await expect(button).toBeFocused();
        await button.press('Enter');
        await expect(button).toBeFocused();
        await expect(button).toHaveText('Aktivieren');
    });
});

test('gallery upload, approval, keyboard preview and immediate withdrawal', async ({ page }) => {
    const buffer = await require('sharp')({ create: { width: 720, height: 240, channels: 3, background: 'blue' } }).png().toBuffer();
    await visit(page, 'event-gallery', async suffix => {
        const title = 'Blauer Himmel ' + suffix;
        await page.locator('#gallery-file').setInputFiles({ name: 'blue.png', mimeType: 'image/png', buffer });
        await page.locator('#gallery-alt').fill(title);
        await page.locator('#gallery-submit').press('Enter');
        const card = page.locator('[data-gallery-image]', { hasText: title });
        const approve = card.getByRole('button', { name: 'Freigeben' });
        await expect(approve).toBeFocused();
        await expect(card.getByRole('img')).toHaveAttribute('alt', title);
        await approve.press('Enter');
        const expand = card.getByRole('button', { name: 'Vergrößern' });
        await expect(expand).toBeFocused();
        await expand.press('Enter');
        await expect(card.getByRole('button', { name: 'Verkleinern' })).toBeFocused();
        const img = card.getByRole('img');
        await expect.poll(() => img.evaluate(node => node.naturalWidth)).toBe(720);
        const url = await img.getAttribute('src');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await card.getByRole('button', { name: 'Zurückziehen' }).press('Enter');
        await page.locator('#confirm-modal-ok').click();
        await expect(card).toHaveCount(0);
        await expect(page.locator('#gallery-file')).toBeFocused();
        expect((await page.request.get(url)).status()).toBe(404);
        expect((await page.request.get(url + '/preview')).status()).toBe(404);
    });
});

test('application keyboard flow for the applicant and reviewer', async ({ page, browser, baseURL }) => {
    const separate = await browser.newContext({ baseURL });
    const applicant = await separate.newPage();
    const errors = watchErrors(applicant);
    try {
        await loginAs(applicant, 'member');
        await visit(page, 'applications', async suffix => {
            const title = 'Teambewerbung ' + suffix;
            await page.locator('#application-title').fill(title);
            await dates(page, 'application');
            await page.locator('[data-field-label]').first().fill('Deine Erfahrung');
            await page.locator('#application-save').press('Enter');
            const created = page.locator('[data-managed]', { hasText: title });
            await expect(created.getByRole('button')).toBeFocused();
            await applicant.setViewportSize(page.viewportSize());
            await applicant.emulateMedia({ colorScheme: suffix.split('-')[1], reducedMotion: 'reduce' });
            await applicant.goto('/?apply=' + suffix + '#p/applications');
            const form = applicant.locator('[data-apply]', { hasText: title });
            await form.getByLabel(/Deine Erfahrung/).fill('Schach');
            await form.getByRole('button', { name: 'Bewerben' }).press('Enter');
            const mine = applicant.locator('[data-mine]', { hasText: title });
            await expect(mine.getByRole('button', { name: 'Zurückziehen' })).toBeFocused();
            await page.reload();
            const review = page.locator('[data-review]', { hasText: title });
            await expect(review).toContainText('Schach');
            await review.getByLabel('Interne Notiz').fill('Vertraulich');
            await review.getByRole('button', { name: 'Prüfung beginnen' }).press('Enter');
            await expect(review.getByLabel('Rückmeldung')).toBeFocused();
            await review.getByLabel('Rückmeldung').fill('Willkommen!');
            await review.getByRole('button', { name: 'Annehmen' }).press('Enter');
            await expect(review).toContainText('Angenommen');
            await applicant.reload();
            await expect(mine).toContainText('Willkommen!');
            await expect(mine).not.toContainText('Vertraulich');
            expect(await applicant.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await mine.getByRole('button', { name: 'Löschen' }).press('Enter');
            await applicant.locator('#confirm-modal-ok').click();
            await expect(mine).toHaveCount(0);
        });
        expect(errors).toEqual([]);
    } finally { await separate.close(); }
});
