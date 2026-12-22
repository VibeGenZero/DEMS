const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

test('open games from the dashboard, intersect criteria and reset from the keyboard', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    if (isMobile) await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: isMobile ? 'light' : 'dark' });
    await loginAs(page, 'member');
    await page.goto('/#home');
    await page.getByRole('link', { name: 'Offene Spielrunden öffnen' }).press('Enter');
    await expect(page.locator('[data-scope=free]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#sg-filter').fill('Minecraft');
    await page.locator('.sg-filter-options summary').press('Enter');
    await page.locator('#sg-filter-platform').fill('PC');
    await expect(page.locator('#sg-games article[data-game="dev-game-minecraft"]')).toBeVisible();
    await page.locator('#sg-filter-platform').fill('Xbox');
    await expect(page.locator('#sg-games article')).toHaveCount(0);
    await page.locator('#sg-filter-language').fill('Deutsch');
    await page.locator('#sg-filter-style').selectOption('Casual');
    await page.getByRole('button', { name: 'Filter zurücksetzen', exact: true }).press('Enter');
    await expect(page.locator('#sg-filter')).toBeFocused();
    for (const id of ['platform', 'language', 'style']) await expect(page.locator('#sg-filter-' + id)).toHaveValue('');
    await expect(page.locator('#sg-games article[data-game^="dev-game-"]')).toHaveCount(6);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});

test('permission guidance is available on the overview and in the plugin card', async ({ page }) => {
    await loginAs(page, 'admin');
    await page.goto('/#system');
    const overview = page.locator('#system-permissions');
    await expect(overview).toContainText('Spielersuche');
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
    await card.getByRole('button', { name: 'Verwalten' }).click();
    const dialog = page.locator('#sg-manage');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '+10 Min.' }).click();
    await expect(page.getByText('Runde verlängert.', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Runde beenden' }).click();
    await dialog.getByRole('button', { name: 'Ja, Runde beenden' }).click();
    await expect(dialog).toBeHidden();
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
    await expect(page.locator('#sg-tag-fields input')).toHaveCount(5);
    await page.getByLabel('Steam').fill('Spieleabend');
    await expect(page.locator('#sg-dirty')).toHaveText('Ungespeicherte Änderungen');
    await page.locator('#sg-colors [aria-label=Lila]').click();
    await page.locator('#sg-profile [data-action=saveProfile]').click();
    await expect(page.getByText('Profil gespeichert.', { exact: true })).toBeVisible();
    await expect(page.locator('#sg-dirty')).toBeEmpty();
    await page.reload();
    await page.locator('[data-view=profile]').click();
    await expect(page.getByLabel('Steam')).toHaveValue('Spieleabend');
    await expect(page.locator('#sg-colors [aria-label=Lila]')).toHaveAttribute('aria-pressed', 'true');
});

test('navigation keeps drafts intact and separates moderation from the board', async ({ page }, info) => {
    const admin = info.project.name === 'desktop';
    await loginAs(page, admin ? 'admin' : 'member');
    await page.goto('/#p/spielesuche');
    await expect(page.locator('#sg-new')).toBeVisible();
    await expect(page.locator('[data-view=admin]')).toHaveCount(admin ? 1 : 0);
    await expect(page.locator('#sg-catalog, #sg-editor, [data-action=fromDraft]')).toHaveCount(admin ? 3 : 0);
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
    if (admin) {
        await page.locator('#sg-nav [data-view=admin]').click();
        await expect(page.locator('#sg-reports')).toContainText('Tom');
        await expect(page.locator('#sg-bans')).toContainText('Dennis');
        await expect(page.locator('#sg-bans')).not.toContainText('200000000000000016');
    }
});

test('members rate the finished round on the board', async ({ page, isMobile }) => {
    await loginAs(page, isMobile ? 'raider' : 'member');
    await page.goto('/#p/spielesuche');
    const card = page.locator('#sg-ratings article').filter({ hasText: 'Portal 2' });
    await expect(card).toBeVisible();
    if (!isMobile) await expect(card.getByText('Positiv bewertet')).toHaveCount(1);
    await card.getByRole('button', { name: 'Mori (Admin) positiv bewerten' }).click();
    await expect(page.getByText('Bewertung gespeichert.', { exact: true })).toBeVisible();
    await expect(card.getByText('Positiv bewertet')).toHaveCount(isMobile ? 1 : 2);
});

test('details only inform and moderators manage a round in a dialog', async ({ page, isMobile }) => {
    await loginAs(page, isMobile ? 'raider' : 'admin');
    await page.goto('/#p/spielesuche');
    const minecraft = page.locator('#sg-games article[data-game="dev-game-minecraft"]');
    await minecraft.getByRole('button', { name: /Details/ }).click();
    await expect(minecraft.locator('.sg-tools')).toBeVisible();
    await expect(minecraft.locator('.sg-tools .avatar').first()).toBeVisible();
    await expect(minecraft.locator('.sg-tools')).toContainText('Leitung');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(minecraft.getByRole('button', { name: 'Moderieren' })).toHaveCount(isMobile ? 0 : 1);
    if (isMobile) return;
    // Kira leads, Mori (admin) plays along: moderation removes Jonas or bans, but cannot extend
    await minecraft.getByRole('button', { name: 'Moderieren' }).click();
    const dialog = page.locator('#sg-manage');
    await expect(dialog.getByRole('heading', { name: /Minecraft moderieren/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Entfernen' })).toHaveCount(1);
    await expect(dialog.getByRole('button', { name: 'Sperren' })).toHaveCount(2);
    await expect(dialog.getByRole('button', { name: '+10 Min.' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
});

test('profile picks games and members by name, and keeps selections on reload', async ({ page, isMobile }) => {
    await loginAs(page, isMobile ? 'raider' : 'member');
    await page.goto('/#p/spielesuche');
    const profile = page.locator('#sg-nav [data-view=profile]');
    await profile.click();
    await page.locator('#sg-watch').fill('Stardew');
    await page.locator('#sg-watch-results').getByText('Stardew Valley').click();
    await page.locator('#sg-squad').fill('Mori');
    await page.locator('#sg-squad-results button').first().click();
    const saved = page.waitForResponse(r => r.url().endsWith('/spielesuche/play') && r.ok());
    await page.locator('[data-action=saveProfile]').click();
    await saved;
    await expect(page.getByText('Profil gespeichert.', { exact: true })).toBeVisible();
    await page.reload();
    await profile.click();
    await expect(page.locator('#sg-squad-selected')).toContainText('Mori');
    await expect(page.locator('#sg-watch-selected')).toContainText('Stardew Valley');
    await expect(page.locator('#sg-squad-results')).toBeEmpty();
});

test('admins manage shared game presets independently of their round draft', async ({ page }, info) => {
    await loginAs(page, 'admin');
    await page.goto('/#p/spielesuche');
    await page.locator('#sg-new').click();
    await page.locator('#sg-game').fill('Mein Entwurf');
    await page.locator('#sg-nav [data-view=admin]').click();
    await page.getByRole('button', { name: 'Vorlagen verwalten' }).click();
    const list = page.locator('#sg-catalog-list');
    const search = page.getByRole('searchbox', { name: 'Spielvorlagen durchsuchen' });
    const editor = page.locator('#sg-editor');
    const name = 'Portal ' + info.project.name;
    await search.fill('mine');
    await list.getByRole('button', { name: 'Minecraft bearbeiten' }).click();
    await expect(editor.getByLabel('Spiel', { exact: true })).toHaveValue('Minecraft');
    await expect(editor.getByRole('button', { name: 'Zurück zu den Vorlagen' })).toHaveClass(/btn-back/);
    await expect(editor.getByLabel('Werte')).toHaveValue(/Survival, Creative/);
    await editor.getByRole('button', { name: 'Abbrechen' }).click();
    await page.getByRole('button', { name: 'Neue Vorlage' }).click();
    await editor.getByLabel('Spiel', { exact: true }).fill(name);
    await editor.getByLabel('Plattform').fill('PC');
    await editor.getByLabel('Plätze').fill('2');
    await editor.getByRole('button', { name: 'Auswahlfeld hinzufügen' }).click();
    await editor.getByLabel('Feldname').fill('Modus');
    await editor.getByLabel('Werte').fill('Solo, Koop');
    await editor.getByRole('button', { name: 'Vorlage speichern' }).click();
    await search.fill(name);
    await list.getByRole('button', { name: name + ' bearbeiten' }).click();
    await expect(editor.getByLabel('Plätze')).toHaveValue('2');
    await expect(editor.getByLabel('Werte')).toHaveValue('Solo, Koop');
    await editor.getByLabel('Spiel', { exact: true }).fill(name + ' II');
    await editor.getByRole('button', { name: 'Vorlage speichern' }).click();
    await expect(list.getByRole('button', { name: name + ' II bearbeiten' })).toBeVisible();
    await search.fill(name);
    await expect(list.getByRole('button')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('#sg-new').click();
    await expect(page.locator('#sg-game')).toHaveValue('Mein Entwurf');
    await page.locator('#sg-preset').selectOption({ label: name + ' II' });
    await expect(page.locator('#sg-size')).toHaveValue('2');
    await expect(page.locator('#sg-choices')).toContainText('Koop');
    await page.locator('[data-action=fromDraft]').click();
    await expect(editor.getByLabel('Werte')).toHaveValue('Solo, Koop');
    await editor.getByRole('button', { name: 'Zurück zum Rundenentwurf' }).press('Enter');
    await expect(page.locator('#sg-game')).toHaveValue(name + ' II');
    await page.locator('#sg-nav [data-view=admin]').click();
    await page.getByRole('button', { name: 'Vorlagen verwalten' }).click();
    await list.getByRole('button', { name: name + ' II bearbeiten' }).click();
    await editor.getByRole('button', { name: 'Vorlage löschen' }).click();
    await expect(page.locator('#confirm-modal-text')).toContainText(name + ' II');
    await page.locator('#confirm-modal-ok').click();
    await expect(list).toBeVisible();
    await expect(list).not.toContainText(name + ' II');
});

test('the preset editor catches unsupported shop links before posting and keeps the draft', async ({ page }, info) => {
    await loginAs(page, 'admin');
    await page.goto('/#p/spielesuche');
    await page.locator('#sg-nav [data-view=admin]').click();
    await page.getByRole('button', { name: 'Vorlagen verwalten' }).click();
    await page.getByRole('button', { name: 'Neue Vorlage' }).click();
    const editor = page.locator('#sg-editor');
    const shop = editor.getByLabel(/Shoplink/);
    const save = editor.getByRole('button', { name: 'Vorlage speichern' });
    const name = 'EoD ' + info.project.name;
    await editor.getByLabel('Spiel', { exact: true }).fill(name);
    await editor.getByLabel('Plattform').fill('PC');
    await editor.getByRole('button', { name: 'Auswahlfeld hinzufügen' }).click();
    await editor.getByLabel('Feldname').fill('Test');
    await editor.getByLabel('Werte').fill('1, 2, 3');
    const posts = [];
    page.on('request', req => {
        if (req.url().endsWith('/api/plugins/spielesuche/play')) posts.push(req.method());
    });
    for (const link of ['http://localhost:3000/#p/spielesuche', 'https://store.steampowered.com.fake.test']) {
        await shop.fill(link);
        await save.click();
        await expect(shop).toBeFocused();
        await expect(editor.getByRole('alert')).toContainText('leer');
        await expect(editor.getByLabel('Werte')).toHaveValue('1, 2, 3');
        expect(posts).toEqual([]);
    }
    const valid = info.project.name === 'desktop' ? '' : 'https://store.steampowered.com/app/620/';
    await shop.fill(valid);
    await expect(editor.getByRole('alert')).toBeHidden();
    await save.click();
    await page.getByRole('button', { name: name + ' bearbeiten' }).click();
    await expect(shop).toHaveValue(valid);
    expect(posts).toEqual(['POST']);
});

test('preset errors identify each invalid field and clear when corrected', async ({ page }) => {
    await loginAs(page, 'admin');
    await page.goto('/#p/spielesuche');
    await page.locator('#sg-nav [data-view=admin]').click();
    await page.getByRole('button', { name: 'Vorlagen verwalten' }).click();
    await page.getByRole('button', { name: 'Neue Vorlage' }).click();
    const editor = page.locator('#sg-editor');
    const game = editor.getByLabel('Spiel', { exact: true });
    const seats = editor.getByLabel('Plätze');
    const add = editor.getByRole('button', { name: 'Auswahlfeld hinzufügen' });
    await game.fill('  ');
    await seats.fill('1');
    await add.click();
    await add.click();
    const names = editor.getByLabel('Feldname');
    const choices = editor.getByLabel('Werte');
    await names.first().fill('Modus');
    await names.last().fill('modus');
    await choices.first().fill('Koop, Koop');
    await choices.last().fill('A,,B');
    await editor.getByRole('button', { name: 'Vorlage speichern' }).click();
    await expect(game).toBeFocused();
    await expect(game).toHaveAccessibleDescription(/Spielnamen/);
    await expect(seats).toHaveAccessibleDescription(/2 bis 50/);
    await expect(names.last()).toHaveAccessibleDescription(/bereits/);
    await expect(choices.first()).toHaveAccessibleDescription(/mehrfach/);
    await expect(choices.last()).toHaveAccessibleDescription(/leer/);
    await game.fill('minecraft');
    await expect(game).toHaveAccessibleDescription(/bereits/);
    await game.fill('Eine neue Testvorlage');
    await seats.fill('4');
    await names.first().fill('Karte');
    await choices.first().fill('');
    await expect(choices.first()).toHaveAccessibleDescription(/mindestens einen Wert/);
    await choices.first().fill('Wald, Stadt');
    await choices.last().fill('A, B');
    await expect(editor.getByRole('alert')).toHaveCount(0);
    await expect(editor.locator('[aria-invalid=true]')).toHaveCount(0);
});

test('admins search Bootstrap icons, preview colours and reset the game appearance', async ({ page }, info) => {
    await loginAs(page, 'admin');
    await page.goto('/#p/spielesuche');
    const manage = async () => {
        await page.locator('#sg-nav [data-view=admin]').click();
        await page.getByRole('button', { name: 'Vorlagen verwalten' }).click();
    };
    await manage();
    const game = info.project.name === 'desktop' ? 'Minecraft' : 'Fortnite';
    const edit = page.getByRole('button', { name: game + ' bearbeiten' });
    await edit.click();
    const editor = page.locator('#sg-editor');
    await editor.getByRole('button', { name: 'Symbol auswählen' }).click();
    const search = editor.getByRole('searchbox', { name: 'Symbole durchsuchen' });
    await expect(editor.locator('#sg-icon-count')).toContainText('2.050');
    await editor.getByRole('button', { name: 'Nächste Seite' }).click();
    await search.fill('keintreffer1234');
    await expect(editor.getByText('Keine passenden Symbole.')).toBeVisible();
    await search.fill('bi-controller');
    await expect(editor.getByRole('button', { name: 'controller', exact: true })).toBeVisible();
    await search.fill('Rakete');
    await editor.getByRole('button', { name: 'rocket-takeoff', exact: true }).click();
    await editor.getByRole('button', { name: 'Gold', exact: true }).click();
    const preview = editor.locator('#sg-icon-preview .sg-mark');
    await expect(preview.locator('.bi-rocket-takeoff')).toHaveCount(1);
    await expect(preview).toHaveCSS('background-color', 'rgb(241, 196, 15)');
    await expect(preview).toHaveCSS('color', 'rgb(0, 0, 0)');
    await editor.getByLabel('Eigene Symbolfarbe').fill('#133579');
    await expect(preview).toHaveCSS('color', 'rgb(255, 255, 255)');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(preview).toHaveCSS('background-color', 'rgb(19, 53, 121)');
    await editor.getByRole('button', { name: 'Vorlage speichern' }).click();
    await expect(page.locator('#sg-catalog-list .sg-person').filter({ hasText: game }).locator('.bi-rocket-takeoff')).toBeVisible();
    await page.reload();
    if (game === 'Minecraft') {
        const card = page.locator('#sg-games article[data-game="dev-game-minecraft"]');
        await expect(card.locator('.sg-mark .bi-rocket-takeoff')).toBeVisible();
        await expect(card.locator('.sg-mark')).toHaveCSS('background-color', 'rgb(19, 53, 121)');
    }
    await page.locator('#sg-new').click();
    const quick = page.locator('#sg-quick').getByRole('button', { name: new RegExp(game) });
    await expect(quick.locator('.bi-rocket-takeoff')).toBeVisible();
    await manage();
    await edit.click();
    await expect(preview.locator('.bi-rocket-takeoff')).toHaveCount(1);
    await editor.getByRole('button', { name: 'Darstellung zurücksetzen' }).click();
    await editor.getByRole('button', { name: 'Vorlage speichern' }).click();
    await expect(edit).toBeVisible();
    await expect(page.locator('#sg-catalog-list .sg-person').filter({ hasText: game }).locator('.bi-rocket-takeoff')).toHaveCount(0);
});

test.describe('controlled plugin responses', () => {
    // These two cases require Playwright to receive every mocked request.
    test.use({ serviceWorkers: 'block' });

    test('the setup switch fills the required channels before activation', async ({ page, isMobile }) => {
        if (isMobile) return;
        await page.route('**/api/admin/plugins', async route => {
            const response = await route.fetch();
            const json = await response.json();
            const game = json.plugins.find(p => p.id === 'spielesuche');
            Object.assign(game, { status: 'off', enabled: false, settingsValues: {} });
            await route.fulfill({ response, json });
        });
        await loginAs(page, 'admin');
        await page.goto('/#system/plugins');
        const toggle = page.locator('#plugin-spielesuche-enabled');
        await expect(toggle).toBeDisabled();
        await page.getByLabel('Fehlende Discord-Kanäle automatisch erstellen').check();
        await page.locator('[data-click=savePluginSettings][data-plugin-id=spielesuche]').click();
        await expect(toggle).toBeEnabled();
        await expect(page.getByLabel('Kategorie für neue Kanäle').locator('option:checked')).toHaveText('Spielersuche');
        await expect(page.getByLabel('Kanal für Spielersuchen').locator('option:checked')).toContainText('spielersuchen');
        await expect(page.getByLabel('Kanal für die Schnellsuche').locator('option:checked')).toContainText('interface');
    });

    test('server and connection errors stay visible in the preset editor until retry', async ({ page }) => {
        await loginAs(page, 'admin');
        await page.goto('/#p/spielesuche');
        await page.locator('#sg-nav [data-view=admin]').click();
        await page.getByRole('button', { name: 'Vorlagen verwalten' }).click();
        await page.getByRole('button', { name: 'Minecraft bearbeiten' }).click();
        const editor = page.locator('#sg-editor');
        const save = editor.getByRole('button', { name: 'Vorlage speichern' });
        let count = 0;
        await page.route('**/api/plugins/spielesuche/play', route => ++count === 1
            ? route.abort()
            : route.fulfill({ status: 409, json: { error: 'Diese Vorlage wurde inzwischen geändert. Bitte öffne sie erneut.' } }));
        await editor.getByLabel('Plätze').fill('12');
        await save.click();
        await expect(editor.getByRole('alert')).toContainText('Verbindung');
        await save.click();
        await expect(editor.getByRole('alert')).toContainText('Bitte öffne sie erneut.');
        await expect(editor.getByLabel('Plätze')).toHaveValue('12');
        await editor.getByRole('button', { name: 'Abbrechen' }).click();
        await page.getByRole('button', { name: 'Neue Vorlage' }).click();
        await expect(editor.getByRole('alert')).toHaveCount(0);
    });
});
