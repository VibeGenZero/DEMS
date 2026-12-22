/** Shared return, disclosure, focus and form affordances in real views. */
const { test, expect } = require('@playwright/test');
const { loginAs, navigate, watchErrors, tabKey } = require('./helpers');

for (const colorScheme of ['light', 'dark']) {
    test(`return actions keep a frame, arrow, keyboard focus and working destination in ${colorScheme}`, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
        await loginAs(page, 'admin');
        const visits = [
            ['event-library', 'events'], ['event-reports', 'events'], ['event-management', 'events'],
            ['groups', 'profile'], ['directory', 'profile'], ['members', 'admin'], ['insights', 'admin'],
            ['bot-control', 'admin'], ['system', 'admin'], ['news', 'info']
        ];
        for (const [view, parent] of visits) {
            await page.evaluate(route => { location.hash = route; }, view);
            const back = page.locator(`#${view}-section .btn-back[href="#${parent}"]`).first();
            await expect(back, view).toBeVisible();
            await expect(back.locator('.bi-arrow-left'), view).toBeVisible();
            const style = await back.evaluate(el => {
                const css = getComputedStyle(el);
                return { frame: css.borderStyle, contrast: css.borderColor !== 'rgba(0, 0, 0, 0)',
                    shaded: css.backgroundColor !== 'rgba(0, 0, 0, 0)', height: el.offsetHeight, overflow: document.body.scrollWidth - innerWidth };
            });
            expect(style, view).toMatchObject({ frame: 'solid', contrast: true, shaded: true });
            expect(style.height, view).toBeGreaterThanOrEqual(isMobile ? 40 : 32);
            expect(style.overflow, view).toBeLessThanOrEqual(1);
            await back.focus();
            await page.keyboard.press('Enter');
            await expect(page.locator(`#${parent}-section`), view).toBeVisible();
        }
        expect(errors).toEqual([]);
    });
}

test('disclosures replace the native marker with one rotating chevron and use native keyboard actions', async ({ page }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loginAs(page, 'member');
    const summary = page.locator('#event-filter-panel > summary');
    const visual = el => {
        const style = getComputedStyle(el);
        const arrow = getComputedStyle(el, '::after');
        return { list: style.listStyleType, content: arrow.content, transform: arrow.transform,
            height: el.offsetHeight, font: arrow.fontFamily, cursor: style.cursor };
    };
    const closed = await summary.evaluate(visual);
    expect(closed).toMatchObject({ list: 'none', cursor: 'pointer' });
    expect(closed.height).toBeGreaterThanOrEqual(40);
    expect(closed.font).toContain('bootstrap-icons');
    expect(closed.content).not.toBe('none');
    await summary.focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#events-free')).toBeVisible();
    await expect(summary).toBeFocused();
    await expect.poll(async () => (await summary.evaluate(visual)).transform).not.toBe(closed.transform);
    await page.locator('#events-free').check();
    await expect(page.locator('#events-free')).toHaveCSS('background-color', await page.evaluate(() => {
        const css = getComputedStyle(document.documentElement);
        const value = css.getPropertyValue('--accent-fill').trim();
        const color = document.createElement('canvas').getContext('2d');
        color.fillStyle = value;
        const hex = color.fillStyle;
        return hex.startsWith('#') ? 'rgb(' + hex.slice(1).match(/../g).map(s => parseInt(s, 16)).join(', ') + ')' : hex;
    }));
    await summary.press('Enter');
    await expect(page.locator('#events-free')).toBeHidden();
    await navigate(page, 'profile');
    const select = page.locator('#profile-section select.form-select:visible').first();
    await expect(select).toBeVisible();
    await expect(select).not.toHaveCSS('background-image', 'none');
    const settings = page.locator('#profile-section details > summary:visible').first();
    const settingsDisplay = await settings.evaluate(visual);
    expect(settingsDisplay.content).toBe(closed.content);
    await settings.press('Enter');
    await expect(settings).toBeFocused();
    await page.evaluate(() => { location.hash = 'news'; });
    const news = page.locator('#news-list summary').first();
    await expect(news).toBeVisible();
    expect((await news.evaluate(visual)).content).toBe(closed.content);
    await expect(news.locator('.bi-chevron-down')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('small screens keep delivery choices, reports, member tables, event forms and bot metrics within reach', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: isMobile ? 320 : 768, height: 800 });
    await loginAs(page, 'admin');
    for (const [view, ready, expand] of [
        ['members', '#members-table .data-table'], ['insights', '#insights-table .data-table', '#insights-comparison summary'],
        ['profile', '#delivery-panel .table', '#delivery-options summary'],
        ['bot-control', '.bot-stat-item', '[aria-controls="activity-vars-ref"]'],
        ['admin', '#admin-events-table tbody .data-table-title'],
        ['event/dev-event-open', '#comments-section [data-click="replyToComment"]'],
        ['event-management/dev-event-open', '#managed-start'],
        ['event-management/new', '#managed-start']
    ]) {
        await page.evaluate(route => { location.hash = route; }, view);
        if (expand) {
            await page.locator(expand).first().click();
            if (view === 'bot-control') await expect(page.locator('#activity-vars-ref')).toHaveClass(/show/);
        }
        await expect(page.locator(ready).first(), view).toBeVisible();
        const layout = await page.evaluate(() => ({
            body: document.body.scrollWidth - innerWidth,
            surface: [...document.querySelectorAll('.app-section .bot-stat-item, #delivery-panel, #event-management-content')]
                .filter(node => node.offsetWidth && (node.scrollWidth - node.clientWidth > 1 || node.getBoundingClientRect().right > innerWidth + 1))
                .map(node => node.id || node.className)
        }));
        expect.soft(layout, view).toEqual({ body: 0, surface: [] });
        if (view === 'bot-control') {
            const issues = await page.locator('#bot-settings-form').evaluate(form => {
                const { left, right } = form.getBoundingClientRect();
                return [...form.querySelectorAll('button, input, select, code, textarea')].filter(el => {
                    const rect = el.getBoundingClientRect();
                    return rect.width && (rect.left < left - 1 || rect.right > right + 1);
                }).map(el => el.id || el.textContent.trim());
            });
            expect.soft(issues, 'controls fit their card even with the variables expanded').toEqual([]);
            await expect.soft(page.locator('#bot-control-section .container #digest-panel')).toBeVisible();
        }
        if (view === 'admin') {
            const table = page.locator('#admin-events-table');
            expect.soft(await table.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
            const toggle = table.locator('[data-click="toggleAdminSeries"]').first();
            expect.soft((await toggle.boundingBox()).width).toBeGreaterThanOrEqual(32);
            if (isMobile) expect.soft((await table.locator('.data-table-title').first().boundingBox()).height).toBeGreaterThanOrEqual(40);
        }
        if (view.startsWith('event/')) {
            const buttons = page.locator('#comments-section .comment-actions button');
            const sizes = await buttons.evaluateAll(list => list.map(el => el.getBoundingClientRect().height));
            expect.soft(Math.min(...sizes)).toBeGreaterThanOrEqual(isMobile ? 40 : 32);
        }
    }
    expect(errors).toEqual([]);
});

test('the admin toolbar keeps its two menus separate on keyboard and touch', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    if (isMobile) await page.setViewportSize({ width: 320, height: 690 });
    await loginAs(page, 'admin');
    await navigate(page, 'admin');
    const tools = page.locator('#admin-tools-toggle');
    await tools.click();
    await expect(page.locator('#admin-tools-menu')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.admin-toolbar [data-click="loadAuditLog"]')).toBeVisible();
    await expect(page.locator('.admin-toolbar [data-click="showResetModal"]')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(tools).toBeFocused();
    await page.locator('.admin-toolbar-danger .dropdown-toggle').click();
    await expect(page.locator('.admin-toolbar-danger .dropdown-menu')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#admin-tools-menu')).toBeHidden();
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
});

test('event shortcuts and filters keep their names and stay compact on small screens', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    if (isMobile) await page.setViewportSize({ width: 320, height: 750 });
    await loginAs(page, 'admin');
    const actions = page.locator('#events-section .page-actions');
    const links = actions.locator('a');
    await expect(links).toHaveCount(3);
    await expect(links.first()).toHaveAccessibleName('Merkliste und Verlauf');
    await expect(links.last()).toHaveAccessibleName(/Veranstaltungen verwalten/);
    const layout = await links.evaluateAll(nodes => nodes.map(node => {
        const { y, height, right } = node.getBoundingClientRect();
        return [y, height, right <= innerWidth && node.scrollWidth <= node.clientWidth + 1];
    }));
    expect(new Set(layout.map(row => row[0])).size).toBe(1);
    expect(layout.every(([,height,fits]) => height >= 40 && fits)).toBe(true);
    const filters = page.locator('#event-filter-panel summary');
    const categories = page.locator('#category-filter-bar');
    await expect(page.locator('#events-grid .event-card').first()).toBeVisible();
    expect(Math.abs((await categories.boundingBox()).y - (await filters.boundingBox()).y)).toBeLessThan(12);
    await filters.click();
    await expect(page.locator('#events-from')).toBeVisible();
    await expect(page.locator('#event-filter-panel')).toBeInViewport();
    await filters.click();
    await links.first().click();
    await expect(page.locator('#library-content .event-links a').first()).toBeVisible();
    await navigate(page, 'home');
    await expect(page.locator('#home-section .page-actions a.btn').first()).toBeVisible();
    expect(errors).toEqual([]);
});

test('event banner clears the fixed header and detail actions fit on one row', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    if (isMobile) await page.setViewportSize({ width: 320, height: 700 });
    await loginAs(page, 'admin');
    await page.locator('#events-grid [data-event-id="dev-event-open"]').click();
    const back = page.locator('.detail-tools [data-click="closeEventPage"]');
    await expect(back).toHaveAccessibleName('Zurück zur Übersicht');
    await expect(page.locator('#detail-manage')).toBeVisible();
    await expect(page.locator('#event-share-open')).toBeVisible();
    await expect(page.locator('#card-flight')).toBeHidden();
    const artwork = page.locator('#detail-banner-area .event-detail-banner-img');
    await expect(artwork).toHaveCSS('object-fit', 'contain');
    await expect(page.locator('#detail-banner-area').getByRole('img')).toHaveCount(1);
    const layout = await page.evaluate(() => {
        const nav = document.getElementById('main-navbar').getBoundingClientRect();
        const banner = document.getElementById('detail-banner-area').getBoundingClientRect();
        const buttons = [...document.querySelectorAll('.detail-tools > .btn')].map(btn => btn.getBoundingClientRect());
        const centres = buttons.map(button => button.top + button.height / 2);
        return { delta: banner.top - nav.bottom, spread: Math.max(...centres) - Math.min(...centres),
            fits: buttons.every(btn => btn.left >= 0 && btn.right <= innerWidth) };
    });
    expect(layout.delta).toBeGreaterThanOrEqual(-1);
    expect(layout.spread).toBeLessThan(2);
    expect(layout.fits).toBe(true);
    await back.click();
    await expect(page.locator('#events-section')).toBeVisible();
    expect(errors).toEqual([]);
});

test('dashboard statistics keep labels intact and fill each row', async ({ page, isMobile }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loginAs(page, 'admin');
    await navigate(page, 'admin');
    await expect(page.locator('#admin-stats .stat-card')).toHaveCount(7);
    for (const width of isMobile ? [320, 375, 540] : [768, 993, 1200, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        const layout = await page.locator('#admin-stats').evaluate(host => {
            const rows = new Map();
            const broken = [];
            for (const card of host.querySelectorAll('.stat-card')) {
                const label = card.querySelector('.stat-label');
                const rect = card.getBoundingClientRect();
                rows.set(rect.top, rect.right);
                if (label.scrollWidth > label.clientWidth + 1 || label.offsetHeight > parseFloat(getComputedStyle(label).lineHeight) + 1) {
                    broken.push(label.textContent);
                }
            }
            return { gaps: [...rows.values()].filter(right => Math.abs(host.getBoundingClientRect().right - right) > 1), broken };
        });
        expect.soft(layout, String(width)).toEqual({ gaps: [], broken: [] });
    }
    expect(errors).toEqual([]);
});

test('phone titles fit typical event names and route headings have a distinct focus accent', async ({ page, isMobile, browserName }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (isMobile) await page.setViewportSize({ width: 320, height: 760 });
    await loginAs(page, 'admin');
    const search = page.locator('#events-search');
    await expect(search).toHaveAccessibleName('Events durchsuchen');
    // Keep room for the search field's built-in clear affordance.
    const extra = await search.evaluate(async el => {
        await document.fonts.ready;
        const style = getComputedStyle(el);
        const context = document.createElement('canvas').getContext('2d');
        context.font = getComputedStyle(el, '::placeholder').font;
        return el.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
            - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth)
            - parseFloat(style.fontSize) - context.measureText(el.placeholder).width;
    });
    expect.soft(extra).toBeGreaterThanOrEqual(0);
    const card = page.locator('#events-grid .event-card-title').filter({ hasText: 'Speedrun-Marathon' });
    await expect(card).toBeVisible();
    expect.soft(await card.evaluate(title => title.scrollHeight - title.clientHeight)).toBeLessThanOrEqual(1);
    await page.keyboard.press(tabKey(browserName));
    await page.evaluate(() => { location.hash = 'home'; });
    const heading = page.locator('#home-title');
    // The title receives focus synchronously. Its next link arrives with the dashboard response.
    const action = page.locator('#home-actions a[href="#events"]');
    await expect(action).toBeVisible();
    await expect(heading).toBeFocused();
    expect(await heading.evaluate(el => {
        const accent = getComputedStyle(el, '::before');
        return el.matches(':focus-visible') && parseFloat(accent.width) >= 2 && accent.backgroundColor !== 'rgba(0, 0, 0, 0)';
    })).toBe(true);
    await page.keyboard.press(tabKey(browserName));
    await expect(action).toBeFocused();
    await expect(action).toHaveCSS('outline-style', 'solid');
    expect(errors).toEqual([]);
});
