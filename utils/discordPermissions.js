/** Read-only diagnostics shared by the wizard, System and plugin cards. */
const { PermissionsBitField } = require('discord.js');
const { BOT_PERMISSIONS } = require('./botPermissions');

const labels = {
    ManageRoles: 'Rollen verwalten', ManageChannels: 'Kanäle verwalten', SendMessages: 'Nachrichten senden',
    SendMessagesInThreads: 'Nachrichten in Threads senden', CreatePublicThreads: 'Öffentliche Threads erstellen',
    EmbedLinks: 'Links einbetten', MentionEveryone: 'Alle Rollen erwähnen', ViewChannel: 'Kanal ansehen',
    ReadMessageHistory: 'Nachrichtenverlauf anzeigen', UseExternalEmojis: 'Externe Emojis verwenden',
    Connect: 'Verbinden', CreateEvents: 'Events erstellen', ManageWebhooks: 'Webhooks verwalten',
    PinMessages: 'Nachrichten anheften', ManageMessages: 'Nachrichten verwalten', ManageThreads: 'Threads verwalten'
};
const names = new Map(Object.entries(PermissionsBitField.Flags).map(([name, flag]) => [flag, name]));
const invite = BOT_PERMISSIONS.map(({ flag }) => names.get(flag));
const messages = ['ViewChannel', 'SendMessages', 'ReadMessageHistory'];
const rooms = [...messages, 'ManageChannels', 'ManageRoles', 'Connect'];
const createBoard = [...messages, 'ManageChannels', 'EmbedLinks'];

function missingRights(target, required) {
    return required.filter(key => !target.has(key));
}

function describeRights(missing) {
    return missing.map(key => labels[key] || key).join(', ');
}

function missingSetupRights(permissions) {
    return describeRights(missingRights(permissions, createBoard));
}
const serverFix = [
    'Öffne in Discord die Servereinstellungen → Rollen und wähle die Rolle des Bots.',
    'Aktiviere unter „Berechtigungen“ die genannten Rechte und speichere. Prüfe danach erneut.'
];
const channelFix = [
    'Öffne in Discord den betroffenen Kanal oder die Kategorie → Kanal bearbeiten → Berechtigungen.',
    'Wähle die Bot-Rolle oder füge den Bot hinzu. Erlaube die genannten Rechte. Prüfe auch abweichende Regeln für den Bot selbst und die übergeordnete Kategorie.'
];

function unavailable(online) {
    return { checkedAt: new Date().toISOString(), unavailable: true, checks: [{
        level: 'error', title: online ? 'Server nicht erreichbar' : 'Bot ist offline',
        detail: 'Die Discord-Rechte konnten nicht geprüft werden.',
        fix: ['Prüfe unter System → Discord die Server-ID und die Bot-Anmeldung.',
            'Stelle sicher, dass der Bot auf dem Server ist und der Server Members Intent im Developer Portal aktiviert ist. Prüfe anschließend erneut.']
    }] };
}

function permissionReport(guild, config) {
    const checks = [];
    function add(plugin, title, level, detail, fix = [], missing = []) {
        checks.push({ plugin, title, level, detail, fix, missing });
    }
    function rights(plugin, title, target, required, level = 'error') {
        const missing = missingRights(target, required);
        if (!missing.length) return add(plugin, title, 'ok', 'Alle geprüften Rechte sind vorhanden.');
        add(plugin, title, level, 'Fehlende Rechte: ' + describeRights(missing), target === guild ? serverFix : channelFix, missing);
    }
    function channel(plugin, title, id, required, type = 'text') {
        if (!id) return;
        const target = guild.channel(id);
        if (!target || target.type !== type) {
            add(plugin, title, 'error', 'Auswahl ' + id + ' fehlt, ist nicht sichtbar oder hat den falschen Kanaltyp.',
                ['Prüfe in Discord, ob der Kanal noch existiert und der Bot ihn sehen darf.',
                    'Wähle in DEMS ' + (type === 'text' ? 'einen Textkanal' : 'eine Kategorie') + ' und speichere die Auswahl.']);
            return;
        }
        rights(plugin, title + ' · #' + target.name, target, required);
        return target;
    }

    rights('', 'Bot-Rolle · Nachrichten', guild, messages);
    rights('', 'Bot-Rolle · weitere Funktionen', guild, invite.filter(key => !messages.includes(key)), 'warning');
    const announce = [...messages, 'EmbedLinks'];
    if (config.threadSync) announce.push('CreatePublicThreads', 'SendMessagesInThreads', 'ManageWebhooks', 'ManageMessages');
    channel('', 'Ankündigungen', config.announceChannelId, announce);
    channel('', 'Freigaben', config.approvalChannelId, [...messages, 'EmbedLinks']);
    channel('', 'Event-Kategorie', config.eventCategoryId, [...rooms, 'EmbedLinks'], 'category');

    for (const plugin of config.plugins || []) {
        const { id, settings, groups, channels } = plugin;
        const title = feature => plugin.name + ' · ' + feature;
        for (const field of channels) {
            const board = groups && field.key === 'board';
            const required = board || (groups && field.key === 'panel') ? [...messages, 'EmbedLinks'] : messages;
            const target = channel(id, title(field.label), field.id, required);
            if (target && board) {
                rights(id, title('Spotlight · #' + target.name), target, ['PinMessages'], 'warning');
                if (settings.ping && settings.role && !guild.role(settings.role)?.mentionable)
                    rights(id, title('Rollenhinweis · #' + target.name), target, ['MentionEveryone'], 'warning');
            }
        }
        if (groups && (settings.autoChannels || !settings.board || !settings.panel))
            rights(id, title('Automatische Kanaleinrichtung'), guild, createBoard, 'warning');
        if (groups && !settings.board) add(id, title('Kanal für neue Runden'), 'warning',
            'Für öffentliche Spielesuchen ist kein Kanal gewählt.',
            ['Wähle unter System → Plugins einen Kanal für Spielesuchen und speichere.',
                'Alternativ aktiviere die automatische Kanaleinrichtung und speichere erneut.']);
        if (groups && settings.category && (settings.rooms || settings.autoChannels))
            channel(id, title('Kategorie für Spielrunden'), settings.category, settings.rooms ? rooms : createBoard, 'category');
        if (groups && settings.rooms) rights(id, title('Private Räume'), guild, rooms);
        if (plugin.roles && (!groups || settings.role)) rights(id, title('Rollenvergabe'), guild, ['ManageRoles']);
        if (groups && settings.role) {
            const role = guild.role(settings.role);
            if (!role?.assignable || settings.role === settings.modRole)
                add(id, title('Mitspieler-Rolle'), 'error', 'Der Bot darf diese Rolle nicht vergeben.',
                    ['Ordne unter Servereinstellungen → Rollen die Bot-Rolle oberhalb der Mitspieler-Rolle ein.',
                        'Wähle eine eigene, nicht verwaltete Rolle ohne Admin- oder Moderationsrechte. Sie muss sich von der Moderationsrolle unterscheiden.']);
            else add(id, title('Mitspieler-Rolle'), 'ok', 'Die Rolle kann vergeben werden.');
        }
    }
    return { checkedAt: new Date().toISOString(), checks };
}

module.exports = { permissionReport, unavailable, missingSetupRights };
