const { buildEventUrl, buildSiteUrl } = require('../utils/eventUrl');
const { TemplateError, VARIABLES, DEFAULTS, renderMessage, validateMessage } = require('../utils/messageTemplates');

function validateTemplates(req, res, next) {
    try {
        for (const [key, value] of Object.entries(req.body)) {
            validateMessage(key, value);
            if (value) renderMessage(key, value, sample());
        }
        next();
    } catch (error) {
        res.status(400).json({ error: error instanceof TemplateError ? error.message : 'Bitte prüfe die Vorlage.' });
    }
}

function sample() {
    return {
        'post.title': 'Gemeinsamer Abend', 'post.url': buildSiteUrl('community'), 'post.category': 'Neuigkeiten', 'post.summary': 'Wir spielen am Freitag.',
        'event.title': 'Spieleabend', 'event.url': buildEventUrl('vorschau'), 'event.start': '12. April um 18 Uhr',
        'event.changes': 'Der Beginn wurde auf 18 Uhr verschoben.', 'report.summary': 'Ein spannendes Finale.', 'report.url': buildSiteUrl('event-reports'),
        'user.id': '123456789012345678', 'user.name': 'Lea', 'user.mention': '@Lea', 'role.name': 'Team', 'role.mention': '@Team',
        'slot.name': 'Unterstützung', 'slot.emoji': ''
    };
}

function mountMessageTemplates(router) {
    router.get('/bot-messages/catalog', (_req, res) => {
        try {
            res.json({ defaults: DEFAULTS, variables: VARIABLES });
        } catch { res.status(500).json({ error: 'Vorlagen konnten nicht geladen werden.' }); }
    });
    router.post('/bot-messages/preview', (req, res) => {
        try {
            const content = renderMessage(req.body.kind, req.body.template, sample());
            res.json({ content });
        } catch (error) {
            res.status(400).json({ error: error instanceof TemplateError ? error.message : 'Vorschau konnte nicht erstellt werden.' });
        }
    });
}

module.exports = { validateTemplates, mountMessageTemplates };
