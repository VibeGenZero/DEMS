/** Render optional and built-in plugin styles together, as on a community with several enabled pages. */
const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

const pages = [
    ['applications', '#application-title'], ['challenges', '#goal-root .glass-card'], ['event-gallery', '#gallery-event'],
    ['birthdays', '#bd-calendar .bd-actions'], ['badges', '#bd-list .bd-card'],
    ['event-submissions', '.es-tabs'], ['event-feedback', '.ef-summary-head'], ['spielesuche', '#sg-filter'],
    ['game-status', '#game-status-list article'], ['streaming', '#streaming-live article'],
    ['giveaways', '#gv-title'], ['tournaments', '#tn-page'], ['community-levels', '#cl-heading'], ['support-tickets', '#support-draft']
];

const toggles = {
    'event-feedback': '.ef-summary-head', spielesuche: '[data-action="details"]', badges: '[data-click="p:badges:showHolders"]'
};

const staticOptions = {
    birthdays: '#bd-month', challenges: '#goal-type', 'event-gallery': '#gallery-audience', 'support-tickets': '#support-category'
};

function clippedOptions(select) {
    const style = getComputedStyle(select);
    const context = document.createElement('canvas').getContext('2d');
    context.font = style.font;
    const space = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return [...select.options].map(option => option.label).filter(label => context.measureText(label).width > space);
}

function layoutIssues(root) {
    const clipped = [...root.querySelectorAll('.nav-pills, .nav-link, #sg-nav, .sg-scopes, .ef-summary-head, #bd-calendar .bd-actions')]
        .filter(node => node.offsetWidth && (node.scrollWidth > node.clientWidth + 1 ||
            node.getBoundingClientRect().right > window.innerWidth + 1));
    const covered = [...root.querySelectorAll('summary, .disclosure-toggle')].filter(node => {
        if (!node.offsetWidth) return false;
        const arrow = getComputedStyle(node, '::after');
        const reserved = parseFloat(getComputedStyle(node).paddingInlineEnd);
        return !arrow.content || arrow.content === 'none' || reserved < parseFloat(arrow.width) + parseFloat(arrow.insetInlineEnd) ||
            node.querySelector('[class*="bi-chevron"], [class*="bi-caret"]');
    });
    const uneven = [...root.querySelectorAll('.bd-page .bd-actions, .sg-bottom')].filter(row => {
        const heights = [...row.querySelectorAll('button')].map(button => button.offsetHeight).filter(Boolean);
        return Math.max(...heights) - Math.min(...heights) > 2;
    });
    return { page: document.documentElement.scrollWidth > innerWidth, clipped: clipped.map(node => node.className),
        covered: [...new Set(covered.map(node => node.className))], uneven: [...new Set(uneven.map(row => row.className))] };
}

test('official plugin headings, compact controls and disclosures work together', async ({ page }) => {
    test.setTimeout(60_000);
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loginAs(page, 'admin');
    const { plugins } = await (await page.request.get('/api/admin/plugins')).json();
    const { token } = await (await page.request.get('/api/csrf-token')).json();
    const changed = [];
    async function toggle(id, enabled) {
        const result = await page.request.put('/api/admin/plugins/' + id + '/enabled', {
            headers: { 'X-CSRF-TOKEN': token }, data: { enabled }
        });
        expect(result.ok(), await result.text()).toBe(true);
    }
    try {
        for (const [id] of pages) {
            if (plugins.find(plugin => plugin.id === id).status === 'on') continue;
            await toggle(id, true);
            changed.push(id);
        }
        for (const [id, selector] of pages) {
            await page.goto('/?plugin-layout=' + id + '#p/' + id);
            await expect(page.locator(selector).first()).toBeVisible({ timeout: 10_000 });
            const title = await page.locator('#plugin-title').textContent();
            const heading = page.getByRole('heading', { name: title, exact: true });
            await expect.soft(heading, id).toHaveCount(1, { timeout: 500 });
            const titleSize = await heading.first().evaluate(node => parseFloat(getComputedStyle(node).fontSize));
            const tooLarge = await page.locator('#plugin-root .glass-card h2').evaluateAll((nodes, max) => nodes
                .filter(node => node.offsetHeight && parseFloat(getComputedStyle(node).fontSize) >= max)
                .map(node => node.innerText), titleSize);
            expect.soft(tooLarge, id + ' card headings should sit below the page title').toEqual([]);
            for (const [width, colorScheme] of [[320, 'dark'], [375, 'light'], [1440, 'dark']]) {
                await page.setViewportSize({ width, height: 900 });
                await page.emulateMedia({ colorScheme });
                if (staticOptions[id] && width === 320) {
                    expect.soft(await page.locator(staticOptions[id]).evaluate(clippedOptions), id + ' option labels').toEqual([]);
                }
                if (id === 'birthdays') {
                    const extraSpace = await page.locator('.bd-fields').evaluate(fields =>
                        fields.getBoundingClientRect().bottom - fields.querySelector('#bd-month').getBoundingClientRect().bottom);
                    expect.soft(extraSpace, 'birthday fields end with the date inputs').toBeLessThan(2);
                }
                const overflow = await page.locator('#plugin-root').evaluate(layoutIssues);
                expect.soft(overflow, id + ' at ' + width).toEqual({ page: false, clipped: [], covered: [], uneven: [] });
            }
            if (toggles[id]) {
                await page.setViewportSize({ width: 320, height: 900 });
                const trigger = page.locator(toggles[id]).first();
                await expect.soft(trigger).toHaveClass(/disclosure-toggle/, { timeout: 500 });
                const angle = () => trigger.evaluate(button => getComputedStyle(button, '::after').transform);
                const before = await angle();
                await trigger.press('Enter');
                await expect(trigger).toHaveAttribute('aria-expanded', 'true');
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
                await expect.poll(angle).not.toBe(before);
                await expect(trigger).toBeFocused();
                await trigger.press('Space');
                await expect(trigger).toHaveAttribute('aria-expanded', 'false');
                await expect(trigger).toBeFocused();
            }
            if (id === 'support-tickets') {
                await page.setViewportSize({ width: 375, height: 900 });
                await expect.soft(page.locator('#support-empty .empty-state')).toBeHidden({ timeout: 500 });
            }
            if (id === 'game-status' || id === 'streaming') {
                await expect.soft(page.locator(selector).first()).toHaveClass(/glass-card/, { timeout: 500 });
            }
        }
        expect(errors).toEqual([]);
    } finally {
        for (const id of changed) await toggle(id, false);
    }
});
