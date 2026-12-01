/**
 * Boot screen (design 2026-12-01): a few thousand dots fade in scattered over
 * the screen, float for a moment, then glide unhurried into the letters of the
 * boot text and settle into crisp type. Drawn on #boot-canvas, driven by GSAP.
 * The pure helpers are exported for the node tests.
 */

export const BOOT_TEXT_FALLBACK = 'DEM_SYSTEM';
export const BOOT_TEXT_CACHE_KEY = 'dems_boot_text';

const FONT_FAMILY = '"Space Grotesk", sans-serif';
const MAX_DOTS = 4000;
const MAX_DELAY = 0.35;
const TEXT_WAIT_MS = 1500;
const GATHER_START_MS = 600;
// Dots that float before the text is known; more join once it is
const FIRST_DOTS = 1800;

/**
 * The text the dots form: the server's answer, else the last one, else DEM_SYSTEM.
 *
 * @param {Object|null} answer -> JSON of /api/server-info (or null when it failed).
 * @param {string} [cached] -> readCachedBootText().
 * @returns {string}
 */
export function chooseBootText(answer, cached) {
    const text = answer && answer.boot && answer.boot.text;
    if (typeof text === 'string' && text.trim()) return text.trim();
    if (typeof cached === 'string' && cached.trim()) return cached.trim();
    return BOOT_TEXT_FALLBACK;
}

/** Last boot text of this browser; '' when none or storage is blocked. */
export function readCachedBootText() {
    try {
        return localStorage.getItem(BOOT_TEXT_CACHE_KEY) || '';
    } catch {
        return '';
    }
}

/** Remember the boot text for the next start; a blocked storage is ignored. */
export function writeCachedBootText(text) {
    try {
        localStorage.setItem(BOOT_TEXT_CACHE_KEY, text);
    } catch {
        // Private mode: the next start uses the server's answer or DEM_SYSTEM
    }
}

/**
 * Largest font size (in `step`s from `start`) at which the text fits.
 *
 * @param {Function} measure -> (text, size) => width in px.
 * @param {string} text -> Boot text.
 * @param {number} maxWidth -> Available width in px.
 * @param {{ start?: number, min?: number, step?: number }} [options]
 * @returns {number} -> Never below `min`.
 */
export function fitFontSize(measure, text, maxWidth, { start = 76, min = 24, step = 2 } = {}) {
    let size = start;
    while (size > min && measure(text, size) > maxWidth) size -= step;
    return Math.max(size, min);
}

/**
 * The text, or its longest prefix plus „…“ that fits the width.
 *
 * @param {Function} measure -> (text, size) => width in px.
 * @param {string} text -> Boot text.
 * @param {number} size -> Font size in px.
 * @param {number} maxWidth -> Available width in px.
 * @returns {string}
 */
export function clipToWidth(measure, text, size, maxWidth) {
    if (measure(text, size) <= maxWidth) return text;
    const chars = Array.from(text);
    let length = chars.length - 1;
    while (length > 1 && measure(`${chars.slice(0, length).join('').trimEnd()}…`, size) > maxWidth) length--;
    return `${chars.slice(0, length).join('').trimEnd()}…`;
}

/**
 * Sampling distance in px, so the dot count stays below MAX_DOTS.
 *
 * @param {number} width -> Screen width in px.
 * @param {number} inkPixels -> Pixels covered by the text.
 * @returns {number}
 */
export function sampleStep(width, inkPixels) {
    let step = width >= 600 ? 3 : 4;
    while (inkPixels / (step * step) > MAX_DOTS) step++;
    return step;
}

/**
 * Target points: every `step`-th pixel whose alpha byte is above 128.
 *
 * @param {ArrayLike<number>} rgba -> ImageData.data of the text bitmap.
 * @param {number} width -> Bitmap width.
 * @param {number} height -> Bitmap height.
 * @param {number} step -> sampleStep().
 * @param {number} splitX -> Points left of it get the accent colour (end of „DEM“; Infinity = all).
 * @returns {Array<{ x: number, y: number, accent: boolean }>}
 */
export function samplePoints(rgba, width, height, step, splitX) {
    const points = [];
    for (let y = 0; y < height; y += step) {
        for (let x = 0; x < width; x += step) {
            if (rgba[(y * width + x) * 4 + 3] > 128) points.push({ x, y, accent: x < splitX });
        }
    }
    return points;
}

/** Symmetric cubic ease: no overshoot, 0 → 0, 0.5 → 0.5, 1 → 1. */
export function easeInOutCubic(k) {
    return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
}

/**
 * How far one dot is on its way home.
 *
 * @param {number} gather -> Progress of the whole gather, 0..1.
 * @param {number} delay -> The dot's own delay, 0..maxDelay.
 * @param {number} [maxDelay] -> Largest delay of any dot.
 * @returns {number} -> 0..1.
 */
export function dotProgress(gather, delay, maxDelay = MAX_DELAY) {
    return Math.min(1, Math.max(0, (gather - delay) / (1 - maxDelay)));
}

// ── Drawing ─────────────────────────────────────────────────────────────

const fontAt = (size) => `700 ${size}px ${FONT_FAMILY}`;
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function tokenColours() {
    const styles = getComputedStyle(document.documentElement);
    const read = (name, fallback) => (styles.getPropertyValue(name) || '').trim() || fallback;
    return {
        accent: read('--accent-light', '#a78bfa'),
        text: read('--text-primary', '#e4e4e7'),
        glow: read('--accent-glow', 'rgba(139, 92, 246, 0.4)')
    };
}

function newDot(width, height) {
    return {
        hx: Math.random() * width, hy: Math.random() * height,
        ax: 6 + Math.random() * 14, ay: 6 + Math.random() * 14,
        fx: 0.4 + Math.random() * 0.6, fy: 0.4 + Math.random() * 0.6,
        phase: Math.random() * Math.PI * 2, twinkle: Math.random() * Math.PI * 2,
        radius: 0.7 + Math.random() * 1.1, delay: Math.random() * MAX_DELAY,
        tx: 0, ty: 0, accent: true, born: 0
    };
}

/**
 * Lay out the text: font size, clipped text, baseline, the split of „DEM“ and the target points.
 */
function layoutText(text, width, height) {
    const bitmap = document.createElement('canvas');
    bitmap.width = width;
    bitmap.height = height;
    const ctx = bitmap.getContext('2d');
    const measure = (value, size) => { ctx.font = fontAt(size); return ctx.measureText(value).width; };
    const maxWidth = width * 0.86;
    const size = fitFontSize(measure, text, maxWidth);
    const shown = clipToWidth(measure, text, size, maxWidth);
    const y = height / 2 - 8;
    ctx.font = fontAt(size);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000';
    ctx.fillText(shown, width / 2, y);
    const left = width / 2 - ctx.measureText(shown).width / 2;
    const isDems = shown === BOOT_TEXT_FALLBACK;
    const splitX = isDems ? left + ctx.measureText('DEM').width : Infinity;
    const rgba = ctx.getImageData(0, 0, width, height).data;
    let ink = 0;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 128) ink++;
    const points = samplePoints(rgba, width, height, sampleStep(width, ink), splitX);
    return { shown, size, y, left, isDems, points };
}

function drawText(ctx, layout, colours, alpha, width) {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = fontAt(layout.size);
    ctx.textBaseline = 'middle';
    ctx.shadowColor = colours.glow;
    ctx.shadowBlur = 22 * alpha;
    if (layout.isDems) {
        ctx.textAlign = 'left';
        ctx.fillStyle = colours.accent;
        ctx.fillText('DEM', layout.left, layout.y);
        ctx.fillStyle = colours.text;
        ctx.fillText('_SYSTEM', layout.left + ctx.measureText('DEM').width, layout.y);
    } else {
        ctx.textAlign = 'center';
        ctx.fillStyle = colours.accent;
        ctx.fillText(layout.shown, width / 2, layout.y);
    }
    ctx.restore();
}

/**
 * Play the boot screen and call `onDone` once when the text stands.
 *
 * @param {Object} options
 * @param {HTMLCanvasElement} options.canvas -> #boot-canvas.
 * @param {HTMLElement} options.subtitle -> #boot-subtitle (starts transparent).
 * @param {HTMLElement} [options.title] -> #boot-title, gets the text for screen readers.
 * @param {Promise<string>} options.textPromise -> The boot text (chooseBootText of the server answer).
 * @param {boolean} options.reducedMotion -> prefers-reduced-motion: no dots, the text at once.
 * @param {Function} options.onDone -> Called exactly once, also after any error.
 * @returns {void}
 */
export function playBootDots({ canvas, subtitle, title, textPromise, reducedMotion, onDone }) {
    let finished = false;
    let render = null;
    const done = () => {
        if (finished) return;
        finished = true;
        if (render) gsap.ticker.remove(render);
        onDone();
    };
    // The text may come late or never: the last known one or DEM_SYSTEM takes its place
    const textSoon = Promise.race([
        Promise.resolve(textPromise).catch(() => ''),
        wait(TEXT_WAIT_MS).then(() => '')
    ]).then(text => text || readCachedBootText() || BOOT_TEXT_FALLBACK);

    try {
        const width = window.innerWidth;
        const height = window.innerHeight;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        const colours = tokenColours();
        const fontReady = document.fonts ? document.fonts.load(fontAt(76)).catch(() => null) : Promise.resolve();

        if (reducedMotion) {
            Promise.all([textSoon, fontReady]).then(([text]) => {
                const layout = layoutText(text, width, height);
                if (title) title.textContent = layout.shown;
                drawText(ctx, layout, colours, 1, width);
                gsap.set(subtitle, { opacity: 1 });
                setTimeout(done, 600);
            }).catch(done);
            return;
        }

        const st = { appear: 0, gather: 0, text: 0 };
        const started = performance.now();
        const dots = Array.from({ length: FIRST_DOTS }, () => newDot(width, height));
        let layout = null;

        render = () => {
            const t = (performance.now() - started) / 1000;
            ctx.clearRect(0, 0, width, height);
            const dotAlpha = 1 - st.text * 0.85;
            for (const dot of dots) {
                const e = layout ? easeInOutCubic(dotProgress(st.gather, dot.delay)) : 0;
                const x0 = dot.hx + Math.sin(t * dot.fx + dot.phase) * dot.ax * (1 - e);
                const y0 = dot.hy + Math.cos(t * dot.fy + dot.phase) * dot.ay * (1 - e);
                const twinkle = 0.55 + 0.45 * Math.sin(t * 2 + dot.twinkle);
                // Dots that joined later fade in on their own
                const appear = Math.min(st.appear, Math.max(0, (t - dot.born) / 0.5));
                const alpha = appear * (twinkle + (1 - twinkle) * e) * dotAlpha;
                if (alpha <= 0.01) continue;
                ctx.globalAlpha = alpha;
                ctx.fillStyle = dot.accent ? colours.accent : colours.text;
                ctx.beginPath();
                ctx.arc(x0 + (dot.tx - x0) * e, y0 + (dot.ty - y0) * e, dot.radius * (1 - 0.35 * e), 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.globalAlpha = 1;
            if (layout) drawText(ctx, layout, colours, st.text, width);
        };
        gsap.ticker.add(render);
        gsap.to(st, { appear: 1, duration: 0.7, ease: 'sine.out' });

        Promise.all([textSoon, fontReady, wait(GATHER_START_MS)]).then(([text]) => {
            if (finished) return;
            const next = layoutText(text, width, height);
            if (title) title.textContent = next.shown;
            const now = (performance.now() - started) / 1000;
            while (dots.length < next.points.length) dots.push({ ...newDot(width, height), born: now });
            // Shuffled, so the dots of one region do not all fly to the same letter
            const points = next.points.slice().sort(() => Math.random() - 0.5);
            dots.forEach((dot, index) => {
                const point = points[index % points.length];
                dot.tx = point.x;
                dot.ty = point.y;
                dot.accent = point.accent;
            });
            layout = next;
            gsap.timeline({ onComplete: done })
                .to(st, { gather: 1, duration: 1.7, ease: 'none' })
                .to(st, { text: 1, duration: 0.5, ease: 'sine.inOut' }, '-=0.25')
                .to(subtitle, { opacity: 1, duration: 0.5, ease: 'sine.out' }, '-=0.3');
        }).catch(done);
    } catch (err) {
        console.error('Boot screen failed', err);
        done();
    }
}
