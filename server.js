// dotenv >= 17 logs every load by default -> keep the startup output as before
require('dotenv').config({ quiet: true });

// Dev mock mode (DEV_MOCK=true) -> has to adjust the environment before
// firebaseAdmin.js and bot.js read it (see dev/mockMode.js)
const { IS_MOCK_MODE } = require('./dev/mockMode');
const { listenHost, createHostGuard } = require('./dev/studioHost');
const { debugLog, IS_DEBUG } = require('./utils/debugLog');

const express = require('express');
const session = require('express-session');
const path = require('path');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { startBot, whenBotSettled, startReminderScheduler, stopBot, getGuildIconUrl, fetchMemberRoleIds } = require('./bot');
const { resolveServerName } = require('./utils/serverName');
const { getBootSettings, resolveBootText, BOOT_TEXT_DEFAULT } = require('./utils/bootText');
const { createCalendarRouter } = require('./routes/calendar');
const { startPollScheduler, stopPollScheduler } = require('./utils/pollStore');
const { startArchiveScheduler, stopArchiveScheduler } = require('./utils/eventArchive');
const { serviceMonitor, startServiceMonitor } = require('./utils/serviceStatus');
const { startOfferScheduler, stopOfferScheduler } = require('./utils/waitlistOffers');
const { startUpdateCheck, stopUpdateCheck } = require('./utils/updateCheck');
const { createCsrfToken, createRoleRefresh, endDepartedSession } = require('./middleware/auth');
const { createApiLimiter } = require('./middleware/rateLimits');
const { sharedSessionStore } = require('./utils/sessionStore');
const store = require('./firebaseAdmin');
const { runMigrations } = require('./db/migrate');
const { loadSystemConfig } = require('./utils/systemConfig');
const { loadAiSettings, publicAiInfo, isFeatureOn } = require('./ai/settings');
const { pruneUsage } = require('./ai/usage');
const { initSetupState, isSetupRequired } = require('./utils/setupState');
const { createSetupRouter } = require('./routes/setup');
const { privacyGate } = require('./middleware/privacy');
const { lowerPath, isApiOrAuthPath } = require('./utils/requestPath');
const { trustProxySetting } = require('./utils/trustProxy');
const { getPrivacyPolicy } = require('./utils/privacyPolicy');
const { BANNER_FILE, bannerDir, sweepOrphanBanners } = require('./utils/bannerStore');
const { initPlugins, pluginHost } = require('./plugin-sdk');
const { createPluginRouter } = require('./routes/plugins');
const { createPluginStatic } = require('./routes/pluginStatic');
const { createThemeRouter } = require('./routes/pluginTheme');

// Production runs behind a TLS proxy (trust proxy below) -> cookies only over HTTPS
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const app = express();
const PORT = process.env.PORT || 3000;

// Routes match only their exact letter case: /API/… must not reach the /api routers
// past the gates below (security report 2026-11; the gates also compare in lower case)
app.set('case sensitive routing', true);

// Client address behind the TLS proxy (rate limits, X-Forwarded-Proto). Default: one hop,
// only from a proxy on a loopback or private address; TRUST_PROXY overrides (utils/trustProxy.js)
app.set('trust proxy', trustProxySetting(process.env.TRUST_PROXY));

// Plugin studio child (PLUGIN_STUDIO=1, mock mode): only the preview origin and its own loopback port
const studioHostGuard = createHostGuard();
if (studioHostGuard) app.use(studioHostGuard);

// ── Validate required env vars ──────────────────────────────────────────
// A missing SESSION_SECRET is generated and stored at start (utils/systemConfig.js, #138);
// the placeholder from old examples would sign every session with a known secret
if (process.env.SESSION_SECRET === 'your_random_session_secret_here') {
    console.error('❌ SESSION_SECRET steht noch auf dem Standardwert. Bitte in .env ändern oder die Zeile löschen (DEMS erzeugt dann selbst eins).');
    process.exit(1);
}

// ── Health check ────────────────────────────────────────────────────────
// Registered before the session middleware so container health probes do
// not create a new session on every call.
app.get('/healthz', (req, res) => {
    res.json({ status: 'ok' });
});

// ── Security ────────────────────────────────────────────────────────────
const CSP_DIRECTIVES = {
    defaultSrc: ["'self'"],
    // Libraries and fonts are vendored in public/vendor/, so no CDN host is allowed.
    // No inline scripts or handlers: actions run through data-click (public/js/core/actions.js).
    // No inline styles either: markup carries no style attribute and no style element
    // (test/cssRules.test.js). Styles that scripts set through the CSSOM (element.style.…) still work.
    scriptSrc: ["'self'"],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'"],
    styleSrcAttr: ["'none'"],
    fontSrc: ["'self'"],
    imgSrc: ["'self'", "data:", "https:", "blob:"],
    connectSrc: ["'self'", "https://discord.com", "https://cdn.discordapp.com"],
    // Mock mode: the dev panel embeds its console (/dev/console/), see dev/console/
    frameSrc: IS_MOCK_MODE ? ["'self'"] : ["'none'"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'", "https://discord.com"]
};

app.use(helmet({
    contentSecurityPolicy: { directives: CSP_DIRECTIVES },
    crossOriginEmbedderPolicy: false
}));
app.use(cors({
    // Read per request: BASE_URL can come from the setup wizard or the admin "System" view (#138)
    origin: (origin, callback) => callback(null, process.env.BASE_URL || 'http://localhost:3000'),
    credentials: true
}));

// ── Rate limiting ───────────────────────────────────────────────────────
// /api/* is limited per user once the session is read (middleware/rateLimits.js, below)

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: { error: 'Zu viele Login-Versuche.' },
    // Session probes from several visible tabs must not consume the login allowance.
    skip: req => IS_MOCK_MODE || req.path === '/session'
});
app.use('/auth/', authLimiter);

// ── Uploaded banners (W-12) ─────────────────────────────────────────────
app.use(require('./routes/communityApp'));

// Public and read-only (Discord fetches them for embeds); before the session
// middleware so an image request creates no session. Only `<uuid>.<ext>` names.
app.use('/uploads/banners',
    (req, res, next) => (BANNER_FILE.test(req.path.slice(1)) ? next() : res.status(404).end()),
    (req, res, next) => express.static(bannerDir(), { index: false, dotfiles: 'deny', maxAge: '7d', immutable: true })(req, res, next),
    (req, res) => res.status(404).end());

// ── Calendar subscription (GET /calendar/<token>.ics) ──────────────────
// Public: calendar apps fetch it without a session or CSRF token. Before the
// session middleware, the setup and privacy gates and outside /api with own
// limiters (calendar services fetch many members' links from one address)
app.use('/calendar', createCalendarRouter({ skipAddressLimit: IS_MOCK_MODE }));

// ── Middleware ───────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Express 5 leaves req.body undefined when a request carries no body ->
// restore the Express 4 default so handlers can keep destructuring it.
app.use((req, res, next) => {
    if (req.body === undefined) req.body = {};
    next();
});
// The secret may come from the database (#138), so the session middleware is
// built in start() once the configuration is loaded; nothing listens before that
let sessionMiddleware = null;
function createSessionMiddleware() {
    return session({
        // Sessions in the database (PostgreSQL/SQLite) -> logins survive restarts and deploys
        store: sharedSessionStore(),
        secret: process.env.SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        cookie: {
            secure: IS_PRODUCTION,
            httpOnly: true,
            sameSite: 'lax',
            maxAge: 24 * 60 * 60 * 1000 // 24 hours
        }
    });
}
app.use((req, res, next) => sessionMiddleware(req, res, next));
// Per logged-in user, else per IP; dev mock mode: frequent reloads while developing must not hit the limit
app.use('/api/', createApiLimiter({ skip: IS_MOCK_MODE }));
app.use('/auth/session', createApiLimiter({ skip: IS_MOCK_MODE }));

// ── CSRF Protection (Double-Submit Cookie) ──────────────────────────────
app.use((req, res, next) => {
    // Validate on mutating requests to /api/ and /auth/ (logout)
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method) && isApiOrAuthPath(req)) {
        const token = req.headers['x-csrf-token'] || req.headers['x-xsrf-token'];
        if (!token || token !== req.session.csrfToken) {
            return res.status(403).json({ error: 'Ungültiges CSRF-Token. Bitte Seite neu laden.' });
        }
    }

    next();
});

// ── Static files ────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));
// Client files of switched-on plugins (allow-list, routes/pluginStatic.js); after session and CSRF,
// before the role refresh; a file request creates no session (saveUninitialized: false)
app.use('/plugins', createPluginStatic(() => pluginHost()));
app.use(createThemeRouter(() => pluginHost()));
// Dev mock mode: banners of the dummy events (dev/banners, see dev/seedData.js)
if (IS_MOCK_MODE) app.use('/dev-banners', express.static(path.join(__dirname, 'dev', 'banners')));
// Dev mock mode: code executor of the dev panel. Only this page may eval; the app keeps its policy
if (IS_MOCK_MODE) {
    app.use('/dev/console',
        helmet.contentSecurityPolicy({ directives: { ...CSP_DIRECTIVES, scriptSrc: ["'self'", "'unsafe-eval'"], frameAncestors: ["'self'"] } }),
        express.static(path.join(__dirname, 'dev', 'console')));
}

// Roles and admin right of logged-in users are re-read from Discord at most every
// 5 minutes (after static files, so assets never wait for Discord)
app.use(createRoleRefresh({ fetchMemberRoleIds }));
app.use(endDepartedSession);
// Set cookies only for the surviving session. Static responses must not
// overwrite a new login's token with one from an earlier request.
app.use((req, res, next) => {
    // The token is minted only where the SPA asks for it (and at login, startUserSession):
    // sessions are stored in the database, so minting it on every cookie-less request
    // (pages, assets, crawlers) would write a session document each time
    if (req.session && !req.session.csrfToken && req.method === 'GET' && req.path === '/api/csrf-token') {
        req.session.csrfToken = createCsrfToken();
    }

    // Expose token via a dedicated endpoint and in a cookie
    if (req.session && req.session.csrfToken) {
        res.cookie('XSRF-TOKEN', req.session.csrfToken, {
            httpOnly: false, // JS needs to read it
            sameSite: 'strict',
            secure: IS_PRODUCTION
        });
    }

    next();
});
app.use('/api', (req, res, next) => {
    if (req.session?.user && req.path !== '/status') {
        sharedSessionStore().recordActivity(req.sessionID).catch(() => {});
    }
    next();
});

// ── Debug HTTP logging ───────────────────────────────────────────────────
if (IS_DEBUG) {
    app.use((req, res, next) => {
        const start = Date.now();
        const sensitiveFields = ['password', 'token', 'secret', 'key', 'csrftoken', 'code', 'checkincode', 'subscription', 'endpoint', 'p256dh', 'auth', 'keys'];

        // Sanitize body for logging
        let safeBody = null;
        if (!req.path.startsWith('/api/user/push') && req.body && Object.keys(req.body).length) {
            safeBody = Object.fromEntries(
                Object.entries(req.body).map(([k, v]) =>
                    [k, sensitiveFields.includes(k.toLowerCase()) ? '[REDACTED]' : v]
                )
            );
        }

        res.on('finish', () => {
            const ms = Date.now() - start;
            const status = res.statusCode;
            const color = status >= 500 ? '\x1b[31m'
                        : status >= 400 ? '\x1b[33m'
                        : '\x1b[32m';
            const reset = '\x1b[0m';
            const ip = req.ip || req.connection?.remoteAddress || '-';
            console.log(
                `\x1b[90m[DEBUG ${new Date().toTimeString().slice(0,8)}]\x1b[0m` +
                ` \x1b[36m${req.method}\x1b[0m ${req.originalUrl}` +
                ` → ${color}${status}${reset} (${ms}ms) — ${ip}`
            );
            if (safeBody) debugLog('  body', safeBody);
        });

        next();
    });
}

// ── Setup mode (#138) ───────────────────────────────────────────────────
// A fresh installation answers only the setup wizard and the endpoints the
// start page needs until the wizard is completed
const SETUP_OPEN_PATHS = ['/api/csrf-token', '/api/server-info', '/api/maintenance/status', '/api/status', '/api/privacy', '/api/updates'];
app.use((req, res, next) => {
    if (!isSetupRequired()) return next();
    const pathname = lowerPath(req);
    if (!isApiOrAuthPath(req) || pathname.startsWith('/api/setup/') || SETUP_OPEN_PATHS.includes(pathname)) return next();
    res.status(503).json({ error: 'DEMS ist noch nicht eingerichtet.', setupRequired: true });
});
app.use('/api/setup', createSetupRouter());

// Members accept the current privacy policy before anything else (#138)
app.use(privacyGate);

// ── Routes ──────────────────────────────────────────────────────────────
// Dev mock mode: persona login instead of Discord OAuth2 (see dev/devAuth.js)
if (IS_MOCK_MODE) app.use('/auth', require('./dev/devAuth'));
// Dev mock mode: the API behind the dev panel (dev/devRoutes.js)
if (IS_MOCK_MODE) app.use('/api/dev', require('./dev/devRoutes'));
app.use('/auth', require('./routes/auth'));
app.use('/api/events', require('./routes/eventAsk'));
app.use('/api/events', require('./routes/events'));
app.use('/api/management', require('./routes/management'));
app.use('/api/event-management', require('./routes/eventManagement'));
app.use('/api/event-reports', require('./routes/eventReports').router);
app.use('/api/polls', require('./routes/polls'));
app.use('/api/community', require('./routes/community'));
app.use('/api/site/media', require('./routes/siteMedia'));
app.use('/api/site/design', require('./routes/siteDesign'));
require('./utils/communityPosts').onPostPublished(({ post, previous }) => {
    if (post?.scope === 'public' || previous?.scope === 'public') require('./utils/siteSignals').signalSite();
});
app.use('/api/site/editor', require('./routes/siteEditor'));
app.use('/api/site', require('./routes/site'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/user', require('./routes/user'));
// Plugin client list + plugin routes, behind the same session, CSRF and privacy chain as the core
app.use('/api/plugins', createPluginRouter(() => pluginHost()));

// CSRF token endpoint (for frontend to fetch)
app.get('/api/csrf-token', (req, res) => {
    res.json({ token: req.session.csrfToken });
});

// Public maintenance status endpoint (no auth required)
app.get('/api/maintenance/status', async (req, res) => {
    try {
        const { db, doc, getDoc } = require('./firebaseAdmin');
        const snap = await getDoc(doc(db, 'maintenanceSettings', 'config'));
        if (!snap.exists()) {
            return res.json({ active: false });
        }
        const data = snap.data();
        res.json({
            active: !!(data.warningEnabled || data.panicMode),
            warningEnabled: !!data.warningEnabled,
            warningText: data.warningText || '',
            loginDisabled: !!data.loginDisabled,
            registrationDisabled: !!data.registrationDisabled,
            plannedMaintenance: !!data.plannedMaintenance,
            plannedMaintenanceStart: data.plannedMaintenanceStart || '',
            plannedMaintenanceEnd: data.plannedMaintenanceEnd || '',
            plannedMaintenanceText: data.plannedMaintenanceText || '',
            panicMode: !!data.panicMode
        });
    } catch (err) {
        console.error('Maintenance status error:', err);
        res.json({ active: false });
    }
});

// Public service status (utils/serviceStatus.js): which service has a problem right now,
// with a German message for members; details only in /api/admin/system/service-status
app.get('/api/status', (req, res) => {
    try {
        res.json(serviceMonitor().publicSnapshot());
    } catch (err) {
        console.error('Service status error:', err);
        res.status(500).json({ error: 'Der Dienststatus konnte nicht geladen werden.' });
    }
});

// Server info endpoint - server name (env override or Discord API) and icon for the login page
app.get('/api/server-info', async (req, res) => {
    const debugMode = IS_DEBUG;
    let info;
    let ai = { memberAssistant: false, assistantName: '', teaserText: '', adminAssistant: false };
    try {
        ai = { ...publicAiInfo(), adminAssistant: isFeatureOn('adminAssistant') };
        const guildId = process.env.DISCORD_GUILD_ID || '';
        // The icon comes from Discord even when SERVER_NAME overrides the name
        const iconUrl = guildId ? await getGuildIconUrl(guildId) : null;
        // SERVER_NAME overrides the Discord name (utils/serverName.js, shared with the calendar feed)
        const serverName = await resolveServerName();
        // What the dots of the boot screen form (design 2026-12-01)
        const boot = { text: resolveBootText(await getBootSettings(), serverName) };
        info = { serverName, iconUrl, guildId, debugMode, boot };
    } catch (err) {
        console.error('Error fetching server info:', err);
        info = { serverName: 'DEMS', iconUrl: null, guildId: '', debugMode, boot: { text: BOOT_TEXT_DEFAULT } };
        ai = { memberAssistant: false, assistantName: '', teaserText: '', adminAssistant: false };
    }
    // The frontend loads the dev panel only on this flag (public/js/dev/panel.js)
    res.json({ ...info, ai, ...(IS_MOCK_MODE ? { devMock: true } : {}) });
});

// Privacy policy of this installation (#138): public, linked from the login page
app.get('/api/privacy', async (req, res) => {
    try {
        const policy = await getPrivacyPolicy();
        if (!policy) return res.status(404).json({ error: 'Es gibt keine Datenschutzerklärung.' });
        res.json({ markdown: policy.markdown, version: policy.version, updatedAt: policy.updatedAt });
    } catch (err) {
        console.error('Privacy policy error:', err);
        res.status(500).json({ error: 'Die Datenschutzerklärung konnte nicht geladen werden.' });
    }
});

// Updates endpoint
app.get('/api/updates', (req, res) => {
    try {
        const updatesPath = path.join(__dirname, 'updates.json');
        res.sendFile(updatesPath);
    } catch (err) {
        console.error('Updates error:', err);
        res.status(500).json({ error: 'Fehler beim Laden der Updates' });
    }
});

// SPA fallback (Express 5 path syntax: named wildcard, braces make it match "/" too)
app.get('/{*splat}', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ── Start server ────────────────────────────────────────────────────────
// The database comes first: connect, run pending migrations, then open HTTP,
// the bot and the schedulers -> no request ever meets a half-migrated store
let server = null;

async function start() {
    await store.ready();
    // Only an explicitly verified, maintenance-gated pending recovery can run here.
    await require('./utils/backups').backups().restoreOnStartup();
    await runMigrations(store);
    // Stored configuration (setup wizard, admin "System" view) fills what .env leaves empty
    const loaded = await loadSystemConfig();
    console.log(`⚙️ Konfiguration: ${loaded.fromDb} Werte aus der Datenbank, ${loaded.fromEnv} aus der Umgebung (.env).`);
    await loadAiSettings();
    // Plugins (plugin-sdk/): a failure never blocks the start, DEMS then runs without plugins
    try {
        await initPlugins({
            officialDir: path.join(__dirname, 'plugins'),
            customDir: path.resolve(process.env.PLUGINS_DIR || path.join(__dirname, 'data', 'plugins')),
            safeMode: process.env.PLUGINS_SAFE_MODE === 'true',
            mockMode: IS_MOCK_MODE,
            devPluginId: IS_MOCK_MODE ? (process.env.PLUGINS_DEV_ID || '') : ''
        });
    } catch (err) {
        console.error('❌ Plugins konnten nicht gestartet werden, DEMS läuft ohne Plugins:', err.message);
    }
    sessionMiddleware = createSessionMiddleware();
    // Setup mode: no Discord values yet -> the wizard runs, the PIN goes to the log
    await initSetupState({ mockMode: IS_MOCK_MODE });

    const onListen = async (err) => {
        // Express 5 hands listen errors (e.g. EADDRINUSE) to this callback instead
        // of crashing -> exit so a supervisor like Docker can restart the process.
        if (err) {
            console.error(`❌ Server konnte nicht auf Port ${PORT} starten:`, err.message);
            process.exit(1);
        }
        const port = server.address().port;
        if (PORT === '0' && IS_MOCK_MODE && process.env.BASE_URL === 'http://localhost:0') {
            process.env.BASE_URL = `http://localhost:${port}`;
            try {
                await require('./dev/seed').resolveBannerPort(port);
            } catch (error) {
                console.error('Die lokalen Testbanner konnten nicht eingerichtet werden.', error.message);
                process.exit(1);
            }
        }
        console.log(`\n🌐 DEMS Server running at http://localhost:${port}\n`);
        if (PORT === '0' && process.connected) process.send({ type: 'dems-listening', port });
    };
    // Studio previews and servers asking the OS for an ephemeral port stay local.
    const listenAddress = PORT === '0' ? '127.0.0.1' : listenHost();
    server = listenAddress ? app.listen(PORT, listenAddress, onListen) : app.listen(PORT, onListen);

    // Start Discord bot
    startBot(process.env.DISCORD_BOT_TOKEN);

    // Watch Discord, bot, database and AI (every minute; members and admins see problems)
    startServiceMonitor();
    require('./utils/storageMonitor').storageMonitor.start();
    require('./utils/backups').startBackups();

    // Start reminder scheduler (checks every 5 min)
    startReminderScheduler();
    whenBotSettled().then(() => require('./utils/automationRuns').startAutomations());
    startPollScheduler();
    require('./utils/newsMirror').startNewsMirror(undefined, whenBotSettled());
    require('./utils/communityPosts').startPostScheduler(whenBotSettled());
    // Archives events a day after their end; the first run catches up after a pause and
    // waits for the bot, so the Discord announcements of archived events get refreshed (W-01)
    startArchiveScheduler({ waitFor: whenBotSettled() });
    require('./utils/eventPublication').startPublicationScheduler(whenBotSettled());
    // Waitlist offers that were not confirmed in time go to the next member (B-15)
    startOfferScheduler({ waitFor: whenBotSettled() });
    // Tells admins about a newer DEMS release (GitHub releases, every 12 h; off in mock mode)
    startUpdateCheck({ mockMode: IS_MOCK_MODE });
    require('./utils/webPush').startPushDelivery();
    // AI usage counters are kept 90 days: prune at start, then every 6 h like expired sessions
    const pruneAiUsage = () => pruneUsage().catch((err) => console.error('KI-Nutzung konnte nicht bereinigt werden:', err.message));
    pruneAiUsage();
    setInterval(pruneAiUsage, 6 * 60 * 60 * 1000).unref();
    // Uploaded banners no event uses and older than a day (wizard closed without saving, W-12)
    sweepOrphanBanners().then((count) => {
        if (count > 0) console.log(`🧹 ${count} verwaiste Banner gelöscht.`);
    });
}

start().catch((err) => {
    console.error(`❌ Start abgebrochen: ${err.message}`);
    process.exit(1);
});

// ── Graceful Shutdown ───────────────────────────────────────────────────
function gracefulShutdown(signal) {
    console.log(`\n⏹️ ${signal} empfangen. Server wird heruntergefahren...`);
    const finish = async () => {
        stopBot();
        stopPollScheduler();
        stopArchiveScheduler();
        require('./utils/eventPublication').stopPublicationScheduler();
        stopOfferScheduler();
        stopUpdateCheck();
        serviceMonitor().stop();
        require('./utils/automationRuns').stopAutomations();
        require('./utils/storageMonitor').storageMonitor.stop();
        await store.close().catch((err) => console.error('⚠️ Datenbank konnte nicht sauber geschlossen werden:', err.message));
        console.log('✅ Bot, Scheduler & Datenbank gestoppt. Auf Wiedersehen!');
        process.exit(0);
    };
    // A signal during startup: nothing listens yet
    if (!server) return finish();
    server.close(() => {
        console.log('✅ HTTP Server geschlossen.');
        finish();
    });
    // Force exit after 10 seconds
    setTimeout(() => {
        console.error('⚠️ Erzwungener Shutdown nach Timeout.');
        process.exit(1);
    }, 10000);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
