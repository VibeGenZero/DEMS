/** Real publishing and expiry signals are tested after tests using the default entry page. */
const { test, expect } = require('@playwright/test');
const sharp = require('sharp');
const { loginAs, watchErrors } = require('./helpers');

test('an anonymous viewer observes cancellation and follows the updated countdown through Discord', async ({ browser, page, baseURL }) => {
    const guest = await browser.newPage({ baseURL, viewport: { width: 375, height: 844 }, isMobile: true });
    const errors = watchErrors(guest);
    await loginAs(page, 'admin');
    const headers = { 'X-CSRF-TOKEN': (await (await page.request.get('/api/csrf-token')).json()).token };
    const root = '/api/site/editor';
    const original = await (await page.request.get(root + '/draft')).json();
    const events = [];
    let image;
    let revision = original.revision;
    try {
        const banner = await sharp({ create: { width: 440, height: 110, channels: 3, background: '#126' } }).png().toBuffer();
        const uploaded = await page.request.post('/api/site/media', { headers: {
            ...headers, 'Content-Type': 'image/png', 'X-Media-Kind': 'banner',
            'X-Media-Alt': 'Spielfeld', 'X-Media-Visibility': 'public'
        }, data: banner });
        expect(uploaded.status()).toBe(201);
        image = '/api/site/media/' + (await uploaded.json()).id;
        for (const [index, title] of ['Wettkampf', 'Nachbesprechung'].entries()) {
            const startDate = new Date(Date.now() + (index + 2) * 86400000).toISOString();
            const created = await page.request.post('/api/admin/events', { headers, data: {
                title, startDate, description: 'Interne Notiz', status: 'active', approvalMode: 'instant', accessMode: 'open',
                bannerUrl: new URL(image, baseURL).href,
                sitePreview: { enabled: true, text: 'Treffpunkt um 17 Uhr', includeBanner: index === 0 }
            } });
            expect(created.status()).toBe(200);
            events.push((await created.json()).id);
        }
        const draft = await page.request.put(root + '/draft', { headers, data: {
            revision, mode: 'public', blocks: [{ id:'clock', type:'countdown', settings:{}, visibility:'public' }]
        } });
        expect(draft.status()).toBe(200);
        revision++;
        const published = await page.request.post(root + '/published', { headers, data: { revision } });
        expect(published.status()).toBe(200);
        revision++;
        const connection = guest.waitForResponse(resp => resp.url().includes('/api/site/watch'));
        await guest.goto('/');
        const entry = guest.locator('#login-minipage');
        await expect(entry).toContainText('Wettkampf');
        await expect(entry).not.toContainText('Interne Notiz');
        await expect(entry.getByRole('timer')).toContainText('Std');
        await expect(entry.getByRole('img', { name: 'Spielfeld' })).toHaveJSProperty('naturalWidth', 440);
        expect((await connection).status()).toBe(200);
        expect(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        const cancel = await page.request.put('/api/admin/events/' + events[0] + '/cancel', { headers, data: {} });
        expect(cancel.ok()).toBe(true);
        await expect(entry).toContainText('Nachbesprechung');
        await expect(entry).not.toContainText('Wettkampf');
        await expect(entry.getByRole('img', { name: 'Spielfeld' })).toHaveCount(0);
        await entry.getByRole('link', { name: 'Mit Discord zum Event' }).click();
        await guest.locator('a[href="/auth/dev-login/member"]').click();
        await expect(guest).toHaveURL(new RegExp('#event/' + events[1] + '$'));
        await expect(guest.locator('#detail-title')).toContainText('Nachbesprechung');
        expect(errors).toEqual([]);
    } finally {
        await guest.close();
        if (revision > original.revision) {
            const removed = await page.request.delete(root + '/published', { headers, data: { revision } });
            if (removed.ok()) await page.request.put(root + '/draft', { headers, data: { ...original, revision: revision + 1 } });
        }
        for (const id of events) await page.request.delete('/api/admin/events/' + id, { headers });
        if (image) await page.request.delete(image, { headers });
    }
});
