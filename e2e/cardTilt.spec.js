const { test, expect } = require('@playwright/test');
const { loginAs, watchErrors } = require('./helpers');

const overview = page => page.locator('#events-grid a.event-card').first();

async function ready(page) {
    await loginAs(page, 'member');
    const card = overview(page);
    await expect(card).toBeVisible();
    await expect.poll(() => card.evaluate(link => window.gsap.isTweening(link))).toBe(false);
    return card;
}

async function neutral(card) {
    const face = card.locator('.event-card-surface');
    await expect(face).toHaveCSS('transform', 'none');
    await expect(face).not.toHaveClass(/is-tilted/);
    expect(await face.evaluate(el => [...el.style].filter(name => name.startsWith('--card-')))).toEqual([]);
}

// Check the face as it appears, even on a busy runner where the flight can finish before the next assertion.
async function watchFlight(card) {
    return card.evaluate(link => {
        const layer = document.getElementById('card-flight');
        const observer = new MutationObserver(() => {
            const face = layer.querySelector('.event-card-surface');
            if (!face) return;
            const banner = layer.querySelector('.card-flight-banner');
            const poster = banner.querySelector('.event-card-media');
            window.openingFace = {
                layout: getComputedStyle(face).gridTemplateAreas,
                transform: getComputedStyle(face).transform,
                uncropped: [...poster.querySelectorAll('.event-card-banner')].every(img => getComputedStyle(img).objectFit === 'contain'),
                fits: poster.clientHeight === banner.clientHeight && poster.clientWidth === banner.clientWidth
            };
            observer.disconnect();
        });
        observer.observe(layer, { childList: true, subtree: true });
        return { layout: getComputedStyle(link.querySelector('.event-card-surface')).gridTemplateAreas, transform: 'none', uncropped: true, fits: true };
    });
}

test('the card follows a fine mouse without shifting its link or measuring every move', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse geometry');
    const errors = watchErrors(page);
    const card = await ready(page);
    const face = card.locator('.event-card-surface');
    const box = await card.boundingBox();
    const move = fraction => page.mouse.move(box.x + box.width * fraction, box.y + box.height * fraction);
    const read = () => face.evaluate(el => {
        const transform = new DOMMatrix(getComputedStyle(el).transform);
        const light = getComputedStyle(el, '::after');
        return { yaw: Math.sign(transform.m13), pitch: Math.sign(transform.m23),
            x: parseFloat(el.style.getPropertyValue('--card-x')), y: parseFloat(el.style.getPropertyValue('--card-y')),
            light: light.backgroundImage.includes('radial-gradient') && Number(light.opacity) > 0 };
    });
    await card.evaluate(link => {
        const measure = link.getBoundingClientRect.bind(link);
        link.measurements = 0;
        link.getBoundingClientRect = () => { link.measurements++; return measure(); };
    });
    await move(0.2);
    await expect.poll(async () => (await read()).light).toBe(true);
    const near = await read();
    expect(near.yaw * near.pitch).not.toBe(0);
    for (const point of [0.35, 0.6, 0.8]) await move(point);
    await expect.poll(async () => (await read()).yaw).toBe(-near.yaw);
    const far = await read();
    expect(far.pitch).toBe(-near.pitch);
    expect(far.x - near.x).toBeGreaterThan(box.width / 2);
    expect(far.y - near.y).toBeGreaterThan(box.height / 2);
    expect(await card.evaluate(link => link.measurements)).toBeLessThanOrEqual(1);
    expect(await card.boundingBox()).toEqual(box);
    await page.mouse.move(1, 1);
    await neutral(card);
    await page.locator('#view-list-btn').click();
    await expect(page.locator('#events-grid')).toHaveClass(/is-list/);
    await card.hover({ position: { x: 12, y: 15 } });
    await expect(face).toHaveClass(/is-tilted/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const expected = await watchFlight(card);
    await card.click();
    await expect(page.locator('#event-detail-section')).toBeVisible();
    expect(await page.evaluate(() => window.openingFace)).toEqual(expected);
    await expect(page.locator('#card-flight')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(card).toBeVisible();
    await neutral(card);
    expect(errors).toEqual([]);
});

for (const colorScheme of ['dark', 'light']) {
    test(`weekday and status keep AA contrast under the light in ${colorScheme} mode`, async ({ page, isMobile }) => {
        test.skip(isMobile, 'mouse lighting');
        await page.emulateMedia({ colorScheme });
        await ready(page);
        const card = page.locator('#events-grid a.event-card', { hasText: 'Wöchentliches Training' }).first();
        const face = card.locator('.event-card-surface');
        await expect.poll(() => card.evaluate(link => window.gsap.isTweening(link))).toBe(false);
        await card.locator('.date-tile-weekday').hover();
        await expect(face).toHaveClass(/is-tilted/);
        const ratios = await face.evaluate(async el => {
            const { composite, contrastRatio, parseColor } = await import('/js/core/contrast.js');
            await Promise.allSettled(el.getAnimations({ subtree: true }).map(animation => animation.finished));
            const style = getComputedStyle(el);
            const light = getComputedStyle(el, '::after');
            const spot = parseColor(light.backgroundImage.match(/rgba?\([^)]+\)/)[0]);
            spot.a *= Number(light.opacity);
            const surface = composite(parseColor(style.backgroundColor), parseColor(style.getPropertyValue('--bg-primary')));
            return ['.date-tile-weekday', '.chip'].map(selector => {
                const panel = el.querySelector('.event-card-body');
                const label = (selector === '.chip' ? panel : el).querySelector(selector);
                const tile = label.closest('.date-tile') || label;
                const above = Number(getComputedStyle(tile === label ? panel : tile).zIndex) > 0;
                const background = composite(parseColor(getComputedStyle(tile).backgroundColor), above ? composite(spot, surface) : surface);
                const text = parseColor(getComputedStyle(label).color);
                return above ? contrastRatio(text, background) : contrastRatio(composite(spot, text), composite(spot, background));
            });
        });
        expect(Math.min(...ratios), colorScheme).toBeGreaterThanOrEqual(4.5);
    });
}

test('scroll, interruption and keyboard clear the tilt', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse interaction');
    const errors = watchErrors(page);
    const card = await ready(page);
    const face = card.locator('.event-card-surface');
    const engage = async () => {
        await page.mouse.move(1, 1);
        await card.hover({ position: { x: 54, y: 45 } });
        await expect(face).toHaveClass(/is-tilted/);
    };
    for (const interrupt of [
        () => page.evaluate(() => window.dispatchEvent(new Event('blur'))),
        () => card.dispatchEvent('pointercancel', { pointerType: 'mouse' }),
        () => card.dispatchEvent('pointermove', { pointerType: 'pen' }),
        () => page.keyboard.press('Tab'),
        () => page.evaluate(() => window.scrollBy(0, 30))
    ]) {
        await engage();
        await interrupt();
        await neutral(card);
    }
    expect(errors).toEqual([]);
});

test('the card respects live changes to both motion preferences', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse interaction');
    const errors = watchErrors(page);
    const card = await ready(page);
    const face = card.locator('.event-card-surface');
    const move = async x => {
        const box = await card.boundingBox();
        await page.mouse.move(box.x + x, box.y + 25);
        await page.evaluate(() => new Promise(requestAnimationFrame));
    };
    await move(45);
    await expect(face).toHaveClass(/is-tilted/);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await neutral(card);
    await move(75);
    await neutral(card);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await move(100);
    await expect(face).toHaveClass(/is-tilted/);
    await page.locator('html').evaluate(el => { el.dataset.motion = 'reduce'; });
    await neutral(card);
    await move(125);
    await neutral(card);
    await page.locator('html').evaluate(el => { el.dataset.motion = 'system'; });
    await move(145);
    await expect(face).toHaveClass(/is-tilted/);
    expect(errors).toEqual([]);
});

test('compact card captions leave the poster visible and the status row has room', async ({ page, isMobile }) => {
    const card = await ready(page);
    const check = async () => {
        const banner = await card.locator('.event-card-banner').boundingBox();
        const caption = await card.locator('.event-card-category').boundingBox();
        expect(banner.y + banner.height).toBeLessThanOrEqual(caption.y + 1);
        if (isMobile) {
            expect(banner.width / banner.height).toBeGreaterThanOrEqual(1.75);
            const facts = await card.locator('.event-card-facts').boundingBox();
            expect(facts.width).toBeGreaterThan((await card.boundingBox()).width * 0.8);
        }
    };
    if (isMobile) {
        await page.setViewportSize({ width: 320, height: 740 });
        await check();
        await page.setViewportSize({ width: 390, height: 844 });
    }
    await page.locator('#view-list-btn').click();
    await expect(page.locator('#events-grid')).toHaveClass(/is-list/);
    await check();
    const row = isMobile ? 'Wöchentliches Training' : 'Koop-Abend';
    const label = page.locator('#events-grid a.event-card', { hasText: row }).locator('.capacity-text').first();
    expect(await label.evaluate(el => el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) + 1)).toBe(true);
});

test('a touch interaction keeps the compact card level', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'coarse pointer');
    const errors = watchErrors(page);
    const card = await ready(page);
    await card.dispatchEvent('pointermove', { pointerType: 'touch' });
    await neutral(card);
    const expected = await watchFlight(card);
    await card.tap();
    await expect(page.locator('#event-detail-section')).toBeVisible();
    expect(await page.evaluate(() => window.openingFace)).toEqual(expected);
    expect(errors).toEqual([]);
});
