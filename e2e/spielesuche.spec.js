const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers');

test('permission guidance is available on the overview and in the plugin card', async ({ page }) => {
    await loginAs(page, 'admin');
    await page.goto('/#system');
    const overview = page.locator('#system-permissions');
    await expect(overview).toContainText('Spielesuche');
    await expect(overview).toContainText('Simulation');
    const checked = page.waitForResponse(r => r.url().endsWith('/system/discord-permissions') && r.ok());
    await overview.getByRole('button', { name: 'Rechte prüfen' }).click();
    await checked;
    await page.goto('/#system/plugins');
    const card = page.locator('[data-permission-plugin="spielesuche"]');
    await expect(card).toContainText('Keine Probleme');
    await card.getByText(/erfolgreich geprüft/).click();
    await expect(card.getByText(/Spotlight/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the setup switch fills the required channels before activation', async ({ page, isMobile }) => {
    if (isMobile) return;
    await loginAs(page, 'admin');
    await page.route('**/api/admin/plugins', async route => {
        const response = await route.fetch();
        const json = await response.json();
        const game = json.plugins.find(p => p.id === 'spielesuche');
        Object.assign(game, { status: 'off', enabled: false, settingsValues: {} });
        await route.fulfill({ response, json });
    });
    await page.goto('/#system/plugins');
    const toggle = page.locator('#plugin-spielesuche-enabled');
    await expect(toggle).toBeDisabled();
    await page.getByLabel('Fehlende Discord-Kanäle automatisch erstellen').check();
    await page.locator('[data-click=savePluginSettings][data-plugin-id=spielesuche]').click();
    await expect(toggle).toBeEnabled();
    await expect(page.getByLabel('Kategorie für neue Kanäle').locator('option:checked')).toHaveText('Spielersuche');
    await expect(page.getByLabel('Kanal für Spielesuchen').locator('option:checked')).toContainText('spielersuchen');
    await expect(page.getByLabel('Kanal für die Schnellsuche').locator('option:checked')).toContainText('interface');
});

test('an admin can set the Spotlight cooldown in the plugin settings', async ({ page, isMobile }) => {
    await loginAs(page, 'admin');
    await page.goto('/#system/plugins');
    const cooldown = page.getByLabel('Spotlight-Cooldown pro Mitglied');
    await expect(cooldown).toBeVisible();
    if (isMobile) return; // Only one browser writes the shared server setting.
    await cooldown.selectOption({ label: '30 Minuten' });
    const saved = page.waitForResponse(r => r.url().endsWith('/api/admin/plugins/spielesuche/settings') && r.ok());
    await page.locator('[data-click=savePluginSettings][data-plugin-id=spielesuche]').click();
    await saved;
    await page.reload();
    await expect(cooldown).toHaveValue('30');
});

test('filter the mock rounds by start, availability and membership', async ({ page }) => {
    await loginAs(page, 'admin');
    await page.goto('/#p/spielesuche');
    const demo = page.locator('#sg-games article[data-game^="dev-game-"]');
    await expect(demo).toHaveCount(6);
    await expect(demo.locator('progress')).toHaveCount(6);
    await expect(page.locator('#sg-quick')).toBeHidden();
    const columns = await page.locator('.sg-grid').first().evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(page.viewportSize().width < 600 ? 1 : 3);
    await expect(demo.filter({ hasText: 'Läuft bis' })).toHaveCount(3);
    await expect(demo.filter({ hasText: 'Voll' })).toHaveCount(1);
    const active = page.getByRole('region', { name: /Aktive Runden/ });
    const planned = page.getByRole('region', { name: /Geplante Runden/ });
    await expect(active.locator('[data-game^="dev-game-"]')).toHaveCount(3);
    await expect(planned.locator('[data-game^="dev-game-"]')).toHaveCount(3);
    await expect(active).toContainText('Minecraft');
    await expect(planned).toContainText('Stardew Valley');
    await page.locator('[data-scope=active]').click();
    await expect(demo).toHaveCount(3);
    await expect(planned).toHaveCount(0);
    await page.locator('[data-scope=planned]').click();
    await expect(demo).toHaveCount(3);
    await expect(active).toHaveCount(0);
    await page.locator('[data-scope=free]').click();
    await expect(demo).toHaveCount(5);
    await page.locator('[data-scope=mine]').click();
    await expect(demo).toHaveCount(2);
    await expect(active.getByRole('heading', { level: 4 })).toHaveText('Aktive Runden 1');
    await expect(planned.getByRole('heading', { level: 4 })).toHaveText('Geplante Runden 1');
    await page.locator('#sg-filter').fill('Stardew Valley');
    await expect(active).toHaveCount(0);
    await expect(planned).toBeVisible();
    await page.locator('#sg-filter').fill('Kein Treffer');
    await expect(planned).toHaveCount(0);
    await expect(page.getByText('Keine passenden Runden')).toBeVisible();
});

test('create and close a game through the member page', async ({ page }, info) => {
    await loginAs(page, info.project.name === 'desktop' ? 'member' : 'raider');
    await expect(page.locator('#nav-p-spielesuche-link')).toBeAttached();
    await page.goto('/#p/spielesuche');
    await expect(page.locator('#sg-filter')).toBeVisible();
    await expect(page.locator('#sg-game')).toBeHidden();
    await page.locator('#sg-new').click();
    const game = 'Portal ' + info.project.name;
    await page.locator('#sg-game').fill(game);
    if (info.project.name === 'mobile') {
        await page.locator('#sg-plan').check();
        const time = new Date(Date.now() + 3600000);
        time.setMinutes(time.getMinutes() - time.getTimezoneOffset());
        await page.locator('#sg-start').fill(time.toISOString().slice(0, 16));
        await page.getByRole('button', { name: 'Runde planen' }).click();
    } else await page.locator('#sg-page').getByText('Runde starten').click();
    const card = page.locator('#sg-games article').filter({ hasText: game });
    await expect(card).toContainText('1/4');
    await page.locator('[data-scope=planned]').click();
    await expect(card).toHaveCount(info.project.name === 'mobile' ? 1 : 0);
    await page.locator('[data-scope=mine]').click();
    await expect(card).toBeVisible();
    await page.locator('#sg-filter').fill('Kein Treffer');
    await expect(card).toHaveCount(0);
    await page.locator('[data-action=clear]').click();
    await expect(card).toBeVisible();
    await card.getByText('Runde verwalten').click();
    await card.getByText('Beenden', { exact: true }).click();
    await page.locator('#confirmModal').getByRole('button', { name: 'Runde beenden' }).click();
    await expect(card).toHaveCount(0);
});

test('save a preset as a personal template and edit the community profile', async ({ page }, info) => {
    await loginAs(page, info.project.name === 'desktop' ? 'admin' : 'newbie');
    await expect(page.locator('#nav-p-spielesuche-link')).toBeAttached();
    await page.goto('/#p/spielesuche');
    await page.locator('#sg-new').click();
    await page.locator('#sg-quick-search').fill('mine');
    await page
        .locator('#sg-quick')
        .getByRole('button', { name: /Minecraft/ })
        .click();
    await expect(page.locator('#sg-game')).toHaveValue('Minecraft');
    await page.locator('#sg-library summary').click();
    await page.locator('#sg-title').fill('Meine Welt');
    await page.locator('#sg-library [data-action=save]').click();
    await expect(page.locator('#sg-templates')).toContainText('Meine Welt');
    await page.locator('[data-view=profile]').click();
    await page.locator('#sg-tags').fill('Spieleabend');
    await page.locator('#sg-profile [data-action=profile]').click();
    await expect(page.locator('#sg-summary')).toContainText('Spieleabend');
    await page.reload();
    await page.locator('[data-view=profile]').click();
    await expect(page.locator('#sg-tags')).toHaveValue('Spieleabend');
});

test('navigation keeps drafts intact and separates moderation from the board', async ({ page }, info) => {
    const admin = info.project.name === 'desktop';
    await loginAs(page, admin ? 'admin' : 'member');
    await page.goto('/#p/spielesuche');
    await expect(page.locator('#sg-new')).toBeVisible();
    await expect(page.locator('[data-view=admin]')).toHaveCount(admin ? 1 : 0);
    await page.locator('#sg-new').click();
    await page.locator('#sg-game').fill('Testentwurf');
    for (const key of ['profile', 'ranking', ...(admin ? ['admin'] : []), 'board']) {
        await page.locator('#sg-nav [data-view=' + key + ']').click();
        await expect(page.locator('#sg-' + key)).toBeVisible();
        if (key === 'ranking') {
            await expect(page.locator('#sg-leaders table')).toHaveCount(3);
            await expect(page.locator('#sg-leaders .avatar').first()).toBeVisible();
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await page.locator('#sg-new').click();
    await expect(page.locator('#sg-game')).toHaveValue('Testentwurf');
});

test('profile picks games and members by name, and keeps selections on reload', async ({ page, isMobile }) => {
    await loginAs(page, isMobile ? 'raider' : 'member');
    await page.goto('/#p/spielesuche');
    const profile = page.locator('#sg-nav [data-view=profile]');
    await profile.click();
    await page.locator('#sg-watch').fill('Stardew');
    await page.locator('#sg-watch-results').getByText('Stardew Valley').click();
    await page.locator('[data-action=watch]').click();
    await expect(page.getByText('Spielalarm gespeichert.', { exact: true })).toBeVisible();
    await page.locator('#sg-squad').fill('Mori');
    await page.locator('#sg-squad-results button').first().click();
    const saved = page.waitForResponse(r => r.url().endsWith('/spielesuche/play') && r.ok());
    await page.locator('[data-action=squad]').click();
    await saved;
    await page.reload();
    await profile.click();
    await expect(page.locator('#sg-squad-selected')).toContainText('Mori');
    await expect(page.locator('#sg-watch-selected')).toContainText('Stardew Valley');
    await expect(page.locator('#sg-squad-results')).toBeEmpty();
});
