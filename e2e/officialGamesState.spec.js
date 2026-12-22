const { test, expect } = require('@playwright/test');
const { loginAs, waitForDialog, watchErrors } = require('./helpers');

async function write(page, method, url, data) {
    const { token } = await (await page.request.get('/api/csrf-token')).json();
    const res = await page.request.fetch(url, { method, headers: { 'X-CSRF-TOKEN': token }, data });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
}

async function matrix(page, root) {
    await expect(page.locator(root)).toBeVisible();
    for (const width of [375, 1440]) {
        for (const colorScheme of ['light', 'dark']) {
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        }
    }
}

async function visit({ page, browser, baseURL }, plugin, callback) {
    const context = await browser.newContext({ baseURL, viewport: { width: 375, height: 875 } });
    const member = await context.newPage();
    const errors = [watchErrors(page), watchErrors(member)];
    const toggle = enabled => write(page, 'PUT', '/api/admin/plugins/' + plugin + '/enabled', { enabled });
    await loginAs(page, 'admin');
    await toggle(true);
    try {
        await loginAs(member, 'member');
        const open = target => target.goto('/?optional=' + plugin + '#p/' + plugin);
        await callback({ page, member, open, toggle });
        expect(errors.flat()).toEqual([]);
    } finally {
        await toggle(false);
        await context.close();
    }
}

test('two confirmed teams, keyboard seeding, bracket and explicit publication', async ({ page, browser, baseURL }) => {
    await visit({ page, browser, baseURL }, 'tournaments', async ({ member, open, toggle }) => {
        const { id } = await write(page, 'POST', '/api/admin/events', {
            title: 'Winterpokal', status: 'active', startDate: new Date(Date.now() + 3600000).toISOString(), approvalMode: 'instant'
        });
        try {
            for (const participant of [member, page]) await write(participant, 'POST', '/api/events/' + id + '/register', {});
            const teams = '/api/event-management/' + id + '/teams';
            const { token } = await write(page, 'POST', teams + '/preview', {
                mode: 'balanced', teams: [{ name: 'Süd', capacity: 0 }, { name: 'Nord', capacity: 0 }]
            });
            await write(page, 'POST', teams + '/confirm', { token });
            await open(page);
            await page.locator('#tn-source').selectOption({ label: 'Winterpokal' });
            await page.getByRole('button', { name: 'Nord nach oben' }).press('Enter');
            await expect(page.getByRole('button', { name: 'Nord nach unten' })).toBeFocused();
            await matrix(page, '#tn-setup');
            await page.getByRole('button', { name: 'Turnier starten' }).press('Enter');
            await waitForDialog(page, '#confirmModal');
            await page.locator('#confirm-modal-ok').click();
            await expect(page.locator('#tn-games h2')).toHaveText('Winterpokal');
            await page.locator('#tn-view').press('Enter');
            await expect(page.locator('#tn-view')).toBeFocused();
            await page.getByRole('button', { name: '1. Nord', exact: true }).press('Enter');
            await expect(page.locator('.tn-winner')).toContainText('Nord');
            await matrix(page, '.tn-tree');
            await open(member);
            await expect(member.locator('#tn-games')).not.toContainText('Winterpokal');
            await page.locator('#tn-publish-0').press('Enter');
            await expect(page.locator('#tn-publish-0')).toHaveText('Freigabe zurücknehmen');
            await toggle(false);
            await toggle(true);
            await member.reload();
            await expect(member.locator('.tn-winner')).toContainText('Nord');
            await expect(member.locator('#tn-games [data-team]')).toHaveCount(0);
            await matrix(member, '.tn-board');
        } finally {
            await write(page, 'DELETE', '/api/admin/events/' + id);
        }
    });
});

test('giveaways preserve the private draw until approval across a restart', async ({ page, browser, baseURL }) => {
    await visit({ page, browser, baseURL }, 'giveaways', async ({ member, open, toggle }) => {
        await open(page);
        await page.locator('#gv-title').fill('Spieleabend');
        await page.locator('#gv-rules').fill('Ein Los pro Mitglied.');
        await page.locator('#gv-until').fill('2099-12-01T10:00');
        await page.locator('#gv-count').fill('3');
        await matrix(page, '#gv-page');
        await page.getByRole('button', { name: 'Entwurf speichern' }).press('Enter');
        const heading = page.locator('#gv-list h2').filter({ hasText: 'Spieleabend' });
        await expect(heading).toBeFocused();
        await page.getByRole('button', { name: 'Gewinnspiel starten' }).press('Enter');
        await expect(page.locator('#gv-list')).toContainText('Teilnahme offen');
        await open(member);
        const join = member.getByRole('button', { name: 'Freiwillig teilnehmen' });
        await join.press('Enter');
        await member.getByRole('button', { name: 'Teilnahme zurückziehen' }).press('Enter');
        await join.press('Enter');
        await expect(member.locator('#gv-list')).toContainText('Du nimmst teil.');
        await matrix(member, '#gv-page');
        for (const action of ['Jetzt beenden', 'Einmalig auslosen']) {
            await page.getByRole('button', { name: action }).press('Enter');
            await waitForDialog(page, '#confirmModal');
            await page.locator('#confirm-modal-ok').click();
        }
        await expect(page.locator('#gv-list h3')).toContainText('Vorschau');
        await expect(page.locator('#gv-list li')).toHaveCount(1);
        await toggle(false);
        await toggle(true);
        await member.reload();
        await expect(member.locator('#gv-list')).toContainText('Ergebnis wird noch geprüft');
        await expect(member.locator('#gv-list li')).toHaveCount(0);
        await page.getByRole('button', { name: 'Ergebnis freigeben' }).press('Enter');
        await expect(page.locator('#gv-list h3')).toHaveText('Ergebnis');
        await member.reload();
        await expect(member.locator('#gv-list li')).toHaveCount(1);
    });
});

test('birthday from profile, inline date errors, private withdrawal and removal', async ({ page, browser, baseURL }) => {
    await visit({ page, browser, baseURL }, 'birthdays', async ({ member, open, toggle }) => {
        await member.goto('/#profile');
        await member.locator('#profile-plugin-panels a[href="#p/birthdays/profile"]').press('Enter');
        const day = member.locator('#bd-day');
        await expect(day).toBeFocused();
        await day.fill('31');
        await member.locator('#bd-month').selectOption('2');
        await member.locator('#bd-save').press('Enter');
        await expect(day).toBeFocused();
        await expect(day).toHaveAttribute('aria-invalid', 'true');
        await expect(member.locator('#bd-error')).toContainText('1 bis 29');
        const month = (await member.locator('#bd-calendar .bd-actions h3').textContent()).split(' ')[0];
        await day.fill('12');
        await member.locator('#bd-month').selectOption({ label: month });
        await expect(member.locator('#bd-greet')).toBeDisabled();
        await member.locator('#bd-visible').press('Space');
        await member.locator('#bd-greet').check();
        await member.locator('#bd-save').press('Enter');
        await expect(member.locator('.bd-list li')).toContainText('12. ' + month);
        await matrix(member, '#bd-page');
        await open(page);
        await expect(page.locator('.bd-list li')).toContainText('12. ' + month);
        await page.locator('#bd-next').press('Enter');
        await expect(page.locator('#bd-calendar .bd-actions h3')).not.toContainText(month);
        await expect(page.locator('#bd-next')).toBeFocused();
        await page.locator('#bd-prev').press('Enter');
        await expect(page.locator('.bd-list li')).toContainText('12. ' + month);
        await member.getByRole('button', { name: 'Freigabe widerrufen' }).press('Enter');
        await expect(member.locator('#bd-visible')).not.toBeChecked();
        await toggle(false);
        await toggle(true);
        await page.reload();
        await expect(page.locator('#bd-calendar')).toContainText('Keine Geburtstage freigegeben');
        await member.reload();
        await expect(day).toHaveValue('12');
        await expect(member.locator('#bd-greet')).not.toBeChecked();
        await member.getByRole('button', { name: 'Geburtstag löschen' }).press('Enter');
        await waitForDialog(member, '#confirmModal');
        await member.locator('#confirm-modal-ok').click();
        await expect(day).toHaveValue('');
        await expect(day).toBeFocused();
    });
});

test('one level, private ledger, voluntary ranking and a reversed check-in', async ({ page, browser, baseURL }) => {
    await visit({ page, browser, baseURL }, 'community-levels', async ({ member, open, toggle }) => {
        await open(page);
        await page.locator('#cl-thresholds').fill('100, 250');
        await page.locator('#cl-enabled').press('Space');
        await page.locator('#cl-save').press('Enter');
        await expect(page.locator('#cl-share')).toBeVisible();
        await matrix(page, '#cl-page');
        const { id } = await write(page, 'POST', '/api/admin/events', {
            title: 'Gemeinschaftsabend', status: 'active', startDate: new Date(Date.now() - 60000).toISOString(), approvalMode: 'instant'
        });
        try {
            await write(member, 'POST', '/api/events/' + id + '/register', {});
            const list = await (await page.request.get('/api/admin/events/' + id + '/registrations')).json();
            const path = '/api/admin/registrations/' + list.data[0].id + '/checkin';
            const balance = async () => (await (await member.request.get('/api/plugins/community-levels/')).json()).progress.points;
            await write(page, 'POST', '/api/admin/events/' + id + '/end', {});
            await expect.poll(balance).toBe(90);
            for (let i = 0; i < 2; i++) await write(page, 'PUT', path, { checkedIn: true });
            await expect.poll(balance).toBe(100);
            await open(member);
            await expect(member.locator('#cl-heading')).toHaveText('Level 1');
            await expect(member.locator('#cl-entries li')).toHaveCount(2);
            await expect(member.locator('#cl-save')).toHaveCount(0);
            await member.locator('#cl-share').press('Enter');
            await expect(member.locator('#cl-ranking li')).toHaveCount(1);
            await matrix(member, '#cl-page');
            await page.reload();
            await expect(page.locator('#cl-ranking li')).toContainText('Level 1');
            await expect(page.locator('#cl-entries')).not.toContainText('Gemeinschaftsabend');
            await toggle(false);
            await toggle(true);
            await write(page, 'PUT', path, { checkedIn: false });
            await expect.poll(balance).toBe(90);
            await member.reload();
            await expect(member.locator('#cl-heading')).toHaveText('Level 0');
            await expect(member.locator('#cl-entries')).toContainText('Korrektur');
            await expect(member.locator('#cl-entries li')).toHaveCount(3);
            await member.locator('#cl-share').press('Enter');
            await expect(member.locator('#cl-ranking li')).toHaveCount(0);
        } finally {
            await write(page, 'DELETE', '/api/admin/events/' + id);
        }
    });
});
