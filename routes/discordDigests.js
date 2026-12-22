/** Mounted only on the guarded admin router. */
const { digestSettings, saveDigestSettings, reportPreview, publishReport } = require('../utils/discordDigests');
const { channels } = require('../utils/newsMirror');
const { addAuditLog } = require('../utils/eventUtils');
const { SitePageError, validate } = require('../utils/siteCommon');

function fail(res, error) {
    if (error instanceof SitePageError) return res.status(error.status).json({ error: error.message });
    console.error('Discord-Übersicht fehlgeschlagen', error.name);
    res.status(500).json({ error: 'Die Discord-Übersicht ist gerade nicht verfügbar.' });
}

/** Register schedule settings and explicit report publishing.
 * @param {object} router -> Guarded Express router.
 * @returns {void}
 */
function mountDiscordDigests(router) {
    const path = '/bot/digests';
    router.get(path, async (_req, res) => {
        try {
            const [settings, targets] = await Promise.all([digestSettings(), channels()]);
            res.json({ settings, channels: targets });
        } catch (error) { fail(res, error); }
    });

    router.put(path, async (req, res) => {
        try {
            const saved = await saveDigestSettings(req.body);
            await addAuditLog('UPDATE_DISCORD_DIGESTS', req.session.user.id, saved.results);
            res.json(saved);
        } catch (error) { fail(res, error); }
    });

    router.get(path + '/report/:id', async (req, res) => {
        try {
            res.json({ preview: await reportPreview(req.params.id) });
        } catch (error) { fail(res, error); }
    });

    router.post(path + '/report/:id', async (req, res) => {
        try {
            const { channelId, approved, preview } = req.body;
            validate(typeof preview === 'string', 'Prüfe zuerst die Vorschau.');
            const { state, messageId } = await publishReport({ id: req.params.id, channelId, approved, preview });
            await addAuditLog('PUBLISH_DISCORD_REPORT', req.session.user.id, { state }, req.params.id);
            if (state !== 'sent') {
                const error = state === 'wrong_channel' ? 'Die Nachricht gehört zu einem anderen Kanal.' :
                    state === 'unknown' ? 'Versand unklar. Prüfe den Kanal.' : 'Übertragung fehlgeschlagen. Prüfe die Kanalrechte.';
                return res.status(409).json({ error });
            }
            res.json({ state, messageId });
        } catch (error) { fail(res, error); }
    });
}

module.exports = { mountDiscordDigests };
