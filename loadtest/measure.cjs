/**
 * Isolated local measurements. Never accepts a target URL, account or DB.
 * Usage: node loadtest/measure.cjs [ISO-seed-time] [--smoke]
 */
const { spawnSync } = require('node:child_process');
const { rmSync } = require('node:fs');
const { join } = require('node:path');
const {
    cleanEnv, createClient, createTempDir, parseLastLine, repoPath, runNode, startServer
} = require('../test/helpers');

/**
 * Nearest-rank percentiles. Round only after selecting the samples.
 * @param {Array<{duration: number, bytes: number}>} timings -> Individual requests.
 * @returns {object} -> Durations in milliseconds and total bytes.
 */
function summarize(timings) {
    if (!timings.length) throw new RangeError('Keine Messwerte.');
    const sorted = timings.map(entry => entry.duration).sort((a, b) => a - b);
    const rank = q => Math.round(sorted[Math.ceil(sorted.length * q) - 1] * 100) / 100;
    return {
        requests: timings.length, medianMs: rank(0.5), p95Ms: rank(0.95),
        bytes: timings.reduce((total, entry) => total + entry.bytes, 0)
    };
}

async function measureStartup(baseURL) {
    const { chromium } = require('@playwright/test');
    const { version } = require('../updates.json');
    const browser = await chromium.launch({ args: [
        '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'
    ] });
    const samples = [];
    try {
        for (let pair = 1; pair <= 3; pair++) {
            const context = await browser.newContext({ baseURL, serviceWorkers: 'block' });
            await context.request.get('/auth/dev-login/member', { maxRedirects: 0 });
            const page = await context.newPage();
            await page.addInitScript(current => {
                performance.setResourceTimingBufferSize(2000);
                localStorage.setItem('dems_boot_ts', Date.now());
                localStorage.setItem('dems_last_seen_version', current);
            }, version);
            for (const mode of ['cold', 'warm']) {
                if (mode === 'cold') await page.goto('/');
                else await page.reload();
                await page.locator('#events-grid .event-card').first().waitFor();
                const readyMs = await page.evaluate(() => Math.round(performance.now()));
                await page.waitForLoadState('networkidle');
                const totals = await page.evaluate(() => {
                    const local = ['navigation', 'resource'].flatMap(type => performance.getEntriesByType(type))
                        .filter(entry => new URL(entry.name).origin === location.origin && entry.transferSize > 0);
                    return { requests: local.length, bytes: local.reduce((sum, entry) => sum + entry.transferSize, 0) };
                });
                samples.push({ pair, mode, readyMs, ...totals });
            }
            await context.close();
        }
    } finally {
        await browser.close();
    }
    return samples;
}

async function measureApi(baseURL) {
    const result = {};
    for (const [view, path, persona] of [
        ['login', '/auth/dev-login/member'],
        ['overview', '/api/events?upcoming=1&limit=100', 'member'],
        ['event', '/api/events/dev-event-open', 'member'],
        ['registration', '/api/events/dev-event-open/my-registration', 'member'],
        ['admin', '/api/admin/stats', 'admin'],
        ['insights', '/api/admin/insights?range=90', 'admin']
    ]) {
        const client = createClient(baseURL);
        if (persona) await client.request('/auth/dev-login/' + persona);
        const samples = [];
        for (let n = 0; n < 20; n++) {
            const session = persona ? client : createClient(baseURL);
            const start = performance.now();
            const response = await session.request(path, { signal: AbortSignal.timeout(15000) });
            const bytes = (await response.arrayBuffer()).byteLength;
            if (response.status !== (persona ? 200 : 302)) throw new Error(path + ' HTTP ' + response.status);
            samples.push({ duration: performance.now() - start, bytes });
        }
        result[view] = summarize(samples);
    }
    return result;
}

async function main(args) {
    const seed = new Date(args.find(value => value !== '--smoke') || Date.now()).toISOString();
    const directory = createTempDir('measurement');
    const env = {
        DEV_SQLITE_PATH: join(directory, 'db.sqlite'),
        DEV_UPLOAD_DIR: join(directory, 'uploads'),
        DEV_MOCK: 'true'
    };
    let server;
    try {
        const setup = runNode(`
            const now = new Date(${JSON.stringify(seed)});
            require(${repoPath('dev/seed.js')}).seedIfEmpty(now)
                .then(() => require(${repoPath('dev/volume.js')}).addVolume({ now }))
                .then(counts => console.log(JSON.stringify(counts)));
        `, env);
        if (setup.status !== 0) throw new Error(setup.stderr);
        server = await startServer('dev/start.js', env);
        const startup = await measureStartup(server.baseUrl);
        const api = await measureApi(server.baseUrl);
        console.log(JSON.stringify({ seed, added: parseLastLine(setup.stdout), startup, api }, null, 2));
        if (args.includes('--smoke')) {
            const run = spawnSync('npm', ['run', 'loadtest:smoke'], {
                env: cleanEnv({ BASE_URL: server.baseUrl, K6_NO_USAGE_REPORT: 'true' }),
                stdio: 'inherit', timeout: 120000
            });
            if (run.status !== 0) throw run.error || new Error('Lokaler Lasttest fehlgeschlagen.');
        }
    } finally {
        if (server) await server.stop();
        rmSync(directory, { recursive: true, force: true });
    }
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
module.exports = { summarize };
