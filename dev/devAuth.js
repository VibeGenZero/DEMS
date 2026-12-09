/**
 * Persona login of the dev mock mode.
 *
 * Mounted in front of routes/auth.js only when DEV_MOCK=true. It replaces the
 * Discord OAuth2 round trip with a page listing the mock personas and creates
 * exactly the session the real OAuth2 callback creates.
 */
const path = require('path');
const express = require('express');
const { getLoginBlockReason } = require('../middleware/maintenance');
const { startUserSession } = require('../middleware/auth');
const { saveUserProfile } = require('../utils/userProfile');
const { PERSONAS, findLoadTestPersona, defaultAvatar } = require('./mockGuild');

const router = express.Router();

/**
 * Escape text for use inside HTML.
 *
 * @param {string} value -> Raw text.
 * @returns {string} -> HTML-safe text.
 */
function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Render the persona selection page.
 *
 * @returns {string} -> Complete HTML document.
 */
function renderPersonaPage() {
    const personas = PERSONAS.map(persona => `
        <a class="persona" href="/auth/dev-login/${encodeURIComponent(persona.id)}">
            <img src="${escapeHtml(defaultAvatar(persona.userId))}" alt="" width="48" height="48">
            <span>
                <strong>${escapeHtml(persona.displayName)}</strong>
                <small>${escapeHtml(persona.description)}</small>
            </span>
        </a>`).join('');

    return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DEMS Dev-Login</title>
<link rel="stylesheet" href="/auth/dev-login.css">
</head>
<body>
<main>
    <h1>🧪 Dev-Login</h1>
    <p>Mock-Modus — wähle, als wer du dich anmelden willst.</p>
    ${personas}
</main>
</body>
</html>`;
}

/**
 * GET /auth/dev-login.css — look of the persona page. A file, because the
 * content security policy allows neither a style element nor style attributes.
 */
router.get('/dev-login.css', (req, res) => {
    res.sendFile(path.join(__dirname, 'dev-login.css'));
});

/**
 * GET /auth/discord — the existing login buttons land on the persona page
 */
router.get('/discord', (req, res) => {
    res.redirect('/auth/dev-login');
});

/**
 * GET /auth/discord/callback — no Discord round trip in the mock mode
 */
router.get('/discord/callback', (req, res) => {
    res.redirect('/auth/dev-login');
});

/**
 * GET /auth/dev-login — persona selection
 */
router.get('/dev-login', (req, res) => {
    res.type('html').send(renderPersonaPage());
});

/**
 * GET /auth/dev-login/:personaId — sign in as a persona, or as load-test account
 * `load-<n>` (not listed on the page; docs/wiki/ops/load-testing.md)
 */
router.get('/dev-login/:personaId', async (req, res) => {
    const persona = PERSONAS.find(p => p.id === req.params.personaId) || findLoadTestPersona(req.params.personaId);
    if (!persona) {
        return res.status(404).type('text').send('Unbekannte Persona.');
    }

    try {
        const isAdmin = persona.roles.includes(process.env.DISCORD_ADMIN_ROLE_ID);

        // Same maintenance rules as the real OAuth2 callback
        const blockReason = await getLoginBlockReason(isAdmin);
        if (blockReason) return res.redirect(`/?error=${blockReason}`);

        const avatar = defaultAvatar(persona.userId);
        let isNewUser = false;
        try {
            isNewUser = await saveUserProfile({
                id: persona.userId,
                username: persona.username,
                displayName: persona.displayName,
                avatar
            });
        } catch (err) {
            console.error('Failed to save user profile:', err.message);
        }

        await startUserSession(req, {
            id: persona.userId,
            username: persona.username,
            displayName: persona.displayName,
            avatar,
            roles: [...persona.roles],
            isAdmin,
            isNewUser
        });

        console.log(`🧪 Dev-Login als ${persona.displayName}`);
        res.redirect('/#events');
    } catch (err) {
        console.error('Dev login error:', err);
        res.redirect('/?error=server_error');
    }
});

module.exports = router;
