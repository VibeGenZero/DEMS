/**
 * Admin "System" view (#138), mounted by routes/admin.js below /api/admin
 * (requireAuth + requireAdmin already applied there): the database-backed
 * configuration, the bot invite link, the service status and the privacy policy.
 */
const express = require('express');
const { safeEqual } = require('../middleware/auth');
const { addAuditLog } = require('../utils/eventUtils');
const { buildBotInviteUrl } = require('../utils/botPermissions');
const systemConfig = require('../utils/systemConfig');
const { SNOWFLAKE, normalizeSystemValue, dropsStoredAiKey, botLoginError } = require('../utils/systemValues');
const { savePrivacyPolicy } = require('../utils/privacyPolicy');
const { getBootSettings, saveBootSettings } = require('../utils/bootText');
const { getUpdateStatus } = require('../utils/updateCheck');
const { selectStoreKind } = require('../db/config');
const { PROVIDERS, isAiConfigured } = require('../ai/client');
const { isFeatureOn } = require('../ai/settings');
const { refreshAskIfSwitched } = require('../utils/askRefresh');
const { serviceMonitor } = require('../utils/serviceStatus');

const router = express.Router();

// Keys whose change makes the bot log in again
const BOT_KEYS = ['DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID'];

// Only inspect declared channel fields and the official group settings. No plugin code is called.
async function permissionTargets() {
    const host = require('../plugin-sdk').pluginHost();
    const plugins = [];
    for (const view of host.list()) {
        if (view.status !== 'on') continue;
        const has = key => view.permissions.some(p => p.key === key);
        const groups = has('discord:groups');
        const roles = has('discord:roles');
        if (!groups && !roles && !has('discord:channel')) continue;
        const values = await host.readPublicSettings(view.id);
        const channels = view.settings.filter(field => field.type === 'channel' && values[field.key])
            .map(({ key, label }) => ({ key, label, id: values[key] }));
        const { board, panel, category, autoChannels, role, modRole, ping, rooms } = values;
        plugins.push({ id: view.id, name: view.name, groups, roles, channels,
            settings: groups ? { board, panel, category, autoChannels, role, modRole, ping, rooms } : {} });
    }
    return plugins;
}

router.post('/system/discord-permissions', async (req, res) => {
    try {
        const bot = require('../bot');
        const settings = await bot.getBotSettings();
        const report = await bot.checkDiscordPermissions({
            announceChannelId: require('../utils/botSettings').announceChannelId(settings),
            approvalChannelId: settings.approvalChannel,
            eventCategoryId: process.env.DISCORD_EVENT_CATEGORY_ID,
            threadSync: process.env.DISCORD_THREAD_SYNC === 'true',
            plugins: await permissionTargets()
        });
        res.json(report);
    } catch (err) {
        console.error('Discord permission check failed:', err.name);
        res.status(500).json({ error: 'Die Discord-Rechte konnten nicht geprüft werden.' });
    }
});

/**
 * Facts for the overview of the "System" view; no ids, no secrets.
 *
 * @returns {{ database: 'postgresql'|'sqlite', bot: { online: boolean, guildName: string }, ai: { on: boolean, provider: string } }}
 */
function systemStatus() {
    // Required here: bot.js loads modules that load the routes
    const bot = require('../bot').getBotStatus() || {};
    return {
        database: selectStoreKind(process.env) === 'postgres' ? 'postgresql' : 'sqlite',
        bot: { online: bot.online === true, guildName: bot.guildName || '' },
        ai: aiStatus()
    };
}

/** Whether the AI is usable and with which provider (label); no key, no model. */
function aiStatus() {
    const on = isAiConfigured();
    const provider = on ? ((PROVIDERS[process.env.AI_PROVIDER] || {}).label || 'Mock') : '';
    return { on, provider };
}

/**
 * GET /api/admin/system/settings — every stored key with source (secrets only as isSet)
 * and `status` for the overview
 */
router.get('/system/settings', (req, res) => {
    try {
        res.json({ settings: systemConfig.listSystemSettings(), status: systemStatus() });
    } catch (err) {
        console.error('System settings read error:', err);
        res.status(500).json({ error: 'Systemeinstellungen konnten nicht geladen werden.' });
    }
});

/**
 * PUT /api/admin/system/settings — { password, values: { KEY: value } }
 * Needs the admin reset password. An empty secret keeps the stored one. A new
 * bot token or guild is tried before it is stored.
 */
router.put('/system/settings', async (req, res) => {
    try {
        const { password, values } = req.body;
        if (!safeEqual(password, process.env.ADMIN_RESET_PASSWORD)) {
            return res.status(401).json({ error: 'Ungültiges Admin-Reset-Passwort.' });
        }
        if (!values || typeof values !== 'object' || Array.isArray(values)) {
            return res.status(400).json({ error: 'Keine Werte zum Speichern übergeben.' });
        }

        const changes = {};
        for (const [key, raw] of Object.entries(values)) {
            if (!Object.hasOwn(systemConfig.MANAGED_KEYS, key)) {
                return res.status(400).json({ error: `Der Wert ${key} kann hier nicht geändert werden.` });
            }
            if (systemConfig.isLocked(key)) {
                return res.status(400).json({ error: `${key} steht in .env und kann nur dort geändert werden.` });
            }
            const result = normalizeSystemValue(key, raw);
            if (result.error) return res.status(400).json({ error: result.error });
            if (!result.skip) changes[key] = result.value;
        }
        // A key from .env stays; a stored one never follows a new provider or address
        if (!systemConfig.isLocked('AI_API_KEY') && dropsStoredAiKey(changes)) changes.AI_API_KEY = '';

        // A new token or guild: log in with it first, keep the old values when Discord refuses
        let bot = null;
        const botChanged = BOT_KEYS.some(key => key in changes && changes[key] !== (process.env[key] || ''));
        if (botChanged) {
            const previous = Object.fromEntries(BOT_KEYS.map(key => [key, process.env[key]]));
            for (const key of BOT_KEYS) if (key in changes) process.env[key] = changes[key];
            const { restartBot } = require('../bot');
            bot = await restartBot(process.env.DISCORD_BOT_TOKEN);
            if (!bot.ok) {
                for (const [key, value] of Object.entries(previous)) {
                    if (value === undefined) delete process.env[key];
                    else process.env[key] = value;
                }
                if (previous.DISCORD_BOT_TOKEN) await restartBot(previous.DISCORD_BOT_TOKEN);
                const [status, error] = botLoginError(bot.error);
                return res.status(status).json({ error });
            }
        }

        const askWasOn = isFeatureOn('memberDiscord');
        const saved = await systemConfig.saveSystemValues(changes, { by: req.session.user.id });
        if (saved.changed.length > 0) {
            // Key names only: values of secrets never reach the audit log
            await addAuditLog('UPDATE_SYSTEM_SETTINGS', req.session.user.id, { keys: saved.changed });
        }
        // A changed AI connection can switch /ask and „Frage stellen“ on or off: refreshed in the background
        refreshAskIfSwitched(askWasOn);
        res.json({ success: true, changed: saved.changed, restartRequired: saved.applies.has('restart'), bot });
    } catch (err) {
        console.error('System settings save error:', err);
        res.status(500).json({ error: 'Systemeinstellungen konnten nicht gespeichert werden.' });
    }
});

/**
 * GET /api/admin/system/invite-url — bot invite link of the stored client id
 */
router.get('/system/invite-url', (req, res) => {
    try {
        const clientId = process.env.DISCORD_CLIENT_ID || '';
        if (!SNOWFLAKE.test(clientId)) return res.status(400).json({ error: 'Es ist noch keine gültige Client ID gespeichert.' });
        res.json({ url: buildBotInviteUrl(clientId) });
    } catch (err) {
        console.error('System invite URL error:', err);
        res.status(500).json({ error: 'Der Einladungslink konnte nicht erstellt werden.' });
    }
});

/**
 * GET /api/admin/system/service-status — live state of Discord login, Discord
 * API, bot, database and AI with detail and "since" (utils/serviceStatus.js)
 */
router.get('/system/service-status', (req, res) => {
    try {
        res.json(serviceMonitor().adminSnapshot());
    } catch (err) {
        console.error('Service status error:', err);
        res.status(500).json({ error: 'Der Dienststatus konnte nicht geladen werden.' });
    }
});

/**
 * POST /api/admin/system/service-status/check — run every check now ("Jetzt prüfen")
 */
router.post('/system/service-status/check', async (req, res) => {
    try {
        const monitor = serviceMonitor();
        await monitor.runChecks();
        res.json(monitor.adminSnapshot());
    } catch (err) {
        console.error('Service status check error:', err);
        res.status(500).json({ error: 'Die Dienste konnten nicht geprüft werden.' });
    }
});

/**
 * GET /api/admin/system/update-status — newest DEMS release vs. the running
 * version (utils/updateCheck.js); answers from memory, never waits for GitHub
 */
router.get('/system/update-status', (req, res) => {
    try {
        res.json(getUpdateStatus());
    } catch (err) {
        console.error('Update status error:', err);
        res.status(500).json({ error: 'Versionsinfo konnte nicht geladen werden.' });
    }
});

/**
 * PUT /api/admin/privacy — { markdown }: publish, change or (empty) remove the privacy policy
 */
router.put('/privacy', async (req, res) => {
    try {
        const { markdown } = req.body;
        if (markdown !== undefined && typeof markdown !== 'string') {
            return res.status(400).json({ error: 'Die Datenschutzerklärung muss Text sein.' });
        }
        const saved = await savePrivacyPolicy(markdown || '', req.session.user.id);
        if (saved.changed) await addAuditLog('UPDATE_PRIVACY_POLICY', req.session.user.id, { version: saved.version });
        res.json({ success: true, version: saved.version, changed: saved.changed });
    } catch (err) {
        if (err.code === 'too_long') return res.status(400).json({ error: 'Die Datenschutzerklärung darf höchstens 50000 Zeichen lang sein.' });
        console.error('Privacy policy save error:', err);
        res.status(500).json({ error: 'Die Datenschutzerklärung konnte nicht gespeichert werden.' });
    }
});

// German answers for the codes of saveBootSettings
const BOOT_TEXT_ERRORS = {
    invalid_mode: 'Ungültige Auswahl für den Boot-Screen.',
    empty_text: 'Bitte gib einen Text für den Boot-Screen ein.',
    too_long: 'Der Text für den Boot-Screen darf höchstens 24 Zeichen lang sein.'
};

/**
 * GET /api/admin/boot-text — what the dots of the boot screen form: { mode, customText }
 */
router.get('/boot-text', async (req, res) => {
    try {
        res.json(await getBootSettings());
    } catch (err) {
        console.error('Boot text load error:', err);
        res.status(500).json({ error: 'Die Einstellung für den Boot-Screen konnte nicht geladen werden.' });
    }
});

/**
 * PUT /api/admin/boot-text — { mode: 'dems'|'server'|'custom', customText }
 */
router.put('/boot-text', async (req, res) => {
    try {
        const saved = await saveBootSettings({ mode: req.body.mode, customText: req.body.customText }, req.session.user.id);
        await addAuditLog('UPDATE_BOOT_TEXT', req.session.user.id, { mode: saved.mode });
        res.json({ success: true, ...saved });
    } catch (err) {
        if (BOOT_TEXT_ERRORS[err.code]) return res.status(400).json({ error: BOOT_TEXT_ERRORS[err.code] });
        console.error('Boot text save error:', err);
        res.status(500).json({ error: 'Die Einstellung für den Boot-Screen konnte nicht gespeichert werden.' });
    }
});

module.exports = router;
