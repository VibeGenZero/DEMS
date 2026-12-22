const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

async function write(api, method, url, data) {
    const { token } = await (await api.get('/api/csrf-token')).json();
    const res = await api.fetch(url, { method, headers: { 'X-CSRF-TOKEN': token }, data });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
}

async function eventFixture(page, overrides, run) {
    const errors = watchErrors(page);
    await loginAs(page, 'admin');
    const { id } = await write(page.request, 'POST', '/api/admin/events', {
        title: 'Probetermin', status: 'active', startDate: new Date(Date.now() - 60000).toISOString(),
        approvalMode: 'instant', ...overrides
    });
    try {
        await run(id);
        expect(errors).toEqual([]);
    } finally {
        await write(page.request, 'DELETE', '/api/admin/events/' + id);
    }
}

async function sizes(page) {
    for (const width of [375, 1440]) {
        for (const colorScheme of ['light', 'dark']) {
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
            expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
        }
    }
}

test('relative editor retains a sorted plan and the event page highlights the live point', async ({ page }) => {
    await eventFixture(page, {}, async id => {
        await page.evaluate(id => { location.hash = '#event-management/' + id; }, id);
        await page.locator('#managed-points').locator('..').locator('summary').click();
        const add = page.locator('[data-click=addProgramPoint]:visible');
        await add.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#managed-points [name=point-title]')).toBeFocused();
        await page.keyboard.type('Erster Teil');
        await add.click();
        await page.keyboard.type('Zweiter Teil');
        await page.locator('#managed-points [name=point-start]').last().fill('45');
        await page.locator('#managed-points [data-dir=up]').last().click();
        await expect(page.locator('#managed-points [name=point-title]').first()).toHaveValue('Zweiter Teil');
        await page.locator('#managed-points [data-dir=down]').first().click();
        await sizes(page);
        await page.locator('#managed-save').click();
        await expect(page.locator('#managed-message')).toContainText('gespeichert');
        await page.evaluate(id => { location.hash = '#event/' + id; }, id);
        await expect(page.locator('#detail-schedule [aria-current=step]')).toContainText('Erster Teil');
        await expect(page.locator('#detail-schedule')).toContainText('Als Nächstes · Zweiter Teil');
        await sizes(page);
    });
});

test('team manager pins a participant and confirms the same visible draw', async ({ page }) => {
    await eventFixture(page, {}, async id => {
        await write(page.request, 'POST', '/api/events/' + id + '/register', {});
        await page.evaluate(id => { location.hash = '#event-management/' + id; }, id);
        await page.locator('[data-click=openEventTeams]').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#team-settings [name=team-name]').first()).toBeFocused();
        await page.locator('#team-people select').first().selectOption('1');
        await page.locator('[data-click=previewEventTeams]').click();
        await expect(page.locator('#team-output')).toContainText('Vorschau');
        await expect(page.locator('#team-output li').nth(1)).toContainText('Mori');
        await sizes(page);
        await page.locator('[data-click=confirmEventTeams]').click();
        await expect(page.locator('#team-output')).toContainText('Gespeichert');
        await page.reload();
        await page.locator('[data-click=openEventTeams]').click();
        await expect(page.locator('#team-output li').nth(1)).toContainText('Mori');
    });
});

test('attendance QR needs a separate member confirmation, refreshes the count and can be revoked', async ({ browser, baseURL, page }) => {
    await eventFixture(page, {}, async id => {
        const context = await browser.newContext({ baseURL });
        try {
            const member = await context.newPage();
            await loginAs(member, 'member');
            await write(member.request, 'POST', '/api/events/' + id + '/register', {});
            await write(page.request, 'POST', '/api/admin/events/' + id + '/generate-checkin', {});
            await page.evaluate(id => { location.hash = '#event-management/' + id; }, id);
            await page.locator('[data-click=openEventAttendance]').focus();
            await page.keyboard.press('Enter');
            await expect(page.locator('#attendance-count')).toContainText('0 von 1');
            const created = page.waitForResponse(response => response.url().endsWith('/attendance/qr'));
            await page.locator('#attendance-issue').click();
            const scan = await (await created).json();
            await expect.poll(() => page.locator('#attendance-code img').evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
            await sizes(page);
            await member.evaluate(url => { location.hash = new URL(url).hash; }, scan.url);
            await expect(member.locator('#confirmModal')).toBeVisible();
            await expect(member).toHaveURL(new RegExp('#event/' + id + '$'));
            await expect(page.locator('#attendance-count')).toContainText('0 von 1');
            await member.locator('#confirm-modal-ok').click();
            await expect(page.locator('#attendance-count')).toContainText('1 von 1', { timeout: 9500 });
            await page.bringToFront();
            await page.locator('#attendance-revoke').click();
            await expect(page.locator('#attendance-code img')).toHaveCount(0);
            await page.keyboard.press('Escape');
            await expect(page.locator('#attendanceDialog')).toBeHidden();
            await expect(page.locator('[data-click=openEventAttendance]')).toBeFocused();
        } finally {
            await context.close();
        }
    });
});

test('the published, escaped text report can be viewed while the archived event stays hidden', async ({ browser, baseURL, page }) => {
    await eventFixture(page, { status: 'archived', startDate: '2000-01-01T10:00:00Z' }, async id => {
        await page.evaluate(id => { location.hash = '#event-management/' + id; }, id);
        await page.locator('[data-click=openEventReport]').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#report-summary')).toBeFocused();
        await page.locator('#report-summary').fill('**Rückblick** <script>1</script>');
        await page.locator('[data-click=addReportRow]').click();
        await page.locator('[name=report-name]').fill('Team Nord');
        await page.locator('[data-click=saveEventReport]').click();
        await expect(page.locator('#report-preview')).toContainText('Team Nord');
        await sizes(page);
        await page.locator('[data-click=publishEventReport]').click();
        await expect(page.locator('[data-click=withdrawEventReport]')).toBeVisible();
        const context = await browser.newContext({ baseURL });
        try {
            const member = await context.newPage();
            await loginAs(member, 'member');
            await member.evaluate(id => { location.hash = '#event-reports/' + id; }, id);
            await expect(member.locator('#event-reports-content')).toContainText('Team Nord');
            await expect(member.locator('#event-reports-content script')).toHaveCount(0);
            await sizes(member);
            await page.locator('[data-click=withdrawEventReport]').click();
            await expect(page.locator('[data-click=withdrawEventReport]')).toHaveCount(0);
            await member.reload();
            await expect(member.locator('#event-reports-content')).toContainText('nicht verfügbar');
        } finally {
            await context.close();
        }
    });
});

test('wizard previews requirements and schedules a hidden draft with an explicit announcement channel', async ({ page }) => {
    await eventFixture(page, { status: 'draft', startDate: '2098-01-01T10:00:00Z' }, async id => {
        await page.evaluate(id => { location.hash = '#event-editor/' + id; }, id);
        await expect(page.locator('#event-title')).toHaveValue('Probetermin');
        await page.locator('#wstep-3').click();
        await page.locator('#wizard-requirements summary').click();
        await page.locator('[data-requirement=allRoles][value="110000000000000003"]').check();
        await expect(page.locator('#requirement-description')).toContainText('Alle genannten Rollen');
        await page.locator('#wstep-5').click();
        await page.locator('#event-publish-later').focus();
        await page.keyboard.press('Space');
        await expect(page.locator('#event-publish-at')).toBeEnabled();
        await page.locator('#event-publish-at').fill('2097-12-01T12:00');
        await page.locator('#event-publish-announce').check();
        await page.locator('#event-announce-channel').selectOption('120000000000000002');
        await sizes(page);
        const saved = page.waitForResponse(response => response.request().method() === 'PUT' && response.url().endsWith('/api/admin/events/' + id));
        await page.locator('#wizard-btn-save').click();
        expect((await saved).ok()).toBe(true);
        const data = await (await page.request.get('/api/events/' + id)).json();
        expect(data.publication.state).toBe('scheduled');
        expect(data.requirements.allRoles).toContain('110000000000000003');
        expect(data.status).toBe('draft');
    });
});
