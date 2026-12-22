const { test, expect } = require('@playwright/test');
const { loginAs, openMenu, closeMenu, watchErrors } = require('./helpers');

for (const colorScheme of ['light', 'dark']) {
    test('FAQ, team, links, markdown, layout and keyboard preview in ' + colorScheme, async ({ page, isMobile }) => {
        const errors = watchErrors(page);
        if (isMobile) await page.setViewportSize({ width: 375, height: 844 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await loginAs(page, 'admin');
        await openMenu(page, 'more');
        await page.locator('#nav-website a').click();
        await closeMenu(page);
        await page.locator('#site-mode').selectOption('public');
        const preview = page.locator('#site-preview');
        const editor = page.locator('#site-properties');
        async function add(type) {
            await page.locator('#site-new-type').selectOption(type);
            await page.locator('#site-add').focus();
            await page.keyboard.press('Enter');
            await expect(page.locator('#site-field')).toBeFocused();
        }
        await add('faq');
        await page.locator('#site-field').fill('Was muss ich mitbringen?');
        await editor.locator('[data-key="answer"]').fill('Einen Controller');
        await editor.locator('[data-click="siteAppendItem"]').click();
        await expect(editor.locator('[data-key="question"]').last()).toBeFocused();
        await editor.locator('[data-click="siteDeleteItem"]').last().click();
        await preview.locator('summary').focus();
        await page.keyboard.press('Enter');
        await expect(preview.getByText('Einen Controller')).toBeVisible();
        await add('team');
        await page.locator('#site-field').fill('Alex');
        await editor.locator('[data-key="role"]').fill('Orga');
        await editor.locator('[data-property="align"]').selectOption('center');
        await expect(preview.locator('.site-align-center')).toContainText('Alex');
        await add('partners');
        await page.locator('#site-field').fill('Zum Club');
        await editor.locator('[data-key="url"]').fill('javascript:alert(1)');
        await expect(preview.locator('a')).toHaveCount(0);
        await editor.locator('[data-key="url"]').fill('https://example.org/');
        await expect(preview.getByRole('link', { name: 'Zum Club' })).toHaveAttribute('rel', 'noopener noreferrer');
        await add('markdown');
        await page.locator('#site-field').fill('**Fair spielen** <script>alert(1)</script><img src=x onerror=alert(1)> [Link](javascript:alert)');
        await expect(preview.locator('strong', { hasText: 'Fair spielen' })).toBeVisible();
        await expect(preview.locator('script,img,[onerror],a[href^="javascript:"]')).toHaveCount(0);
        await editor.locator('#site-visibility').selectOption('members');
        await page.locator('#site-as-guest').check();
        await expect(preview).not.toContainText('Fair spielen');
        await expect(preview).toContainText('Alex');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(errors).toEqual([]);
    });
}
