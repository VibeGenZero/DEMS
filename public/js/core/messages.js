/** German UI copy only. Never pass stored field names, IDs or API keys through this catalog. */
const de = Object.freeze({
    'common.missing': 'Keine Angabe',
    'common.retry': 'Wiederholen',
    'common.limited': 'Zu viele Anfragen. Bitte warte einen Moment.',
    'home.forbidden': 'Du hast keinen Zugriff mehr auf diese Übersicht.',
    'common.loading': 'Wird geladen …',
    'common.empty': 'Keine Einträge',
    'nav.home': 'Start',
    'nav.events': 'Events',
    'nav.polls': 'Abstimmungen',
    'nav.profile': 'Mein Profil',
    'nav.community': 'Community-Beiträge',
    'nav.communityGroup': 'Community',
    'nav.helpGroup': 'Hilfe und Info',
    'nav.pluginGroup': 'Erweiterungen',
    'nav.directory': 'Mitgliederverzeichnis',
    'nav.groups': 'Meine Gruppen',
    'nav.admin': 'Admin',
    'nav.manage': 'Verwaltung',
    'nav.website': 'Website',
    'nav.debug': 'Styling Guide',
    'nav.info': 'Info',
    'nav.search': 'Suche',
    'nav.more': 'Mehr',
    'nav.expand': 'Seitenleiste ausklappen',
    'nav.collapse': 'Seitenleiste einklappen',
    'home.greeting': 'Hallo, {name}!',
    'home.anonymous': 'Hallo!',
    'home.loading': 'Deine Übersicht wird geladen …',
    'home.error': 'Deine Übersicht konnte nicht geladen werden.',
    'home.customize': 'Startseite anpassen',
    'home.hidden': 'Keine Bereiche eingeblendet',
    'home.empty': 'Noch kein Termin geplant',
    'home.discover': 'Events entdecken',
    'home.live': 'Dein aktueller Termin',
    'home.next': 'Dein nächster Termin',
    'home.start': 'Zeit bis zum Start',
    'home.open': 'Zum Event',
    'home.noTasks': 'Du hast keine offenen Aufgaben.',
    'home.offer': 'Wartelistenangebot',
    'home.confirm': 'Fest zusagen',
    'home.vote': 'Abstimmen',
    'home.allBadges': 'Alle Badges anzeigen',
    'widget.next': 'Nächster Termin',
    'widget.tasks': 'Offene Aufgaben',
    'widget.week': 'Deine Woche',
    'widget.badges': 'Badges',
    'widget.community': 'Community',
    'widget.discovery': 'Gemerkt und vorgeschlagen',
    'dashboard.autosave': 'Speichert automatisch.',
    'dashboard.saving': 'Wird gespeichert …',
    'dashboard.saved': 'Startseite gespeichert.',
    'dashboard.unchanged': 'Bisherige Auswahl beibehalten.',
    'dashboard.saveFailed': 'Die Startseite konnte nicht gespeichert werden.',
    'week.empty': 'In den nächsten sieben Tagen hast du keine Termine.',
    'week.count': { zero: 'Keine Termine', one: '{count} Termin', other: '{count} Termine' },
    'time.today': 'Heute',
    'time.tomorrow': 'Morgen',
    'time.yesterday': 'Gestern',
    'time.until': 'Bis {deadline}',
    'time.live': 'Läuft gerade',
    'time.since': 'seit {time}',
    'time.pending': 'Termin folgt'
});

const locale = 'de-DE';
const numbers = new Intl.NumberFormat(locale);
const plurals = new Intl.PluralRules(locale);
const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });
const formats = new Map();

/** Always returns plain text. Escape once at the HTML boundary, or use textContent. */
export function uiText(key, values = {}) {
    const fallback = de['common.missing'];
    if (typeof key !== 'string' || !Object.hasOwn(de, key)) return fallback;
    let message = de[key];
    if (typeof message !== 'string') {
        const count = values?.count;
        if (!Number.isFinite(count)) return fallback;
        const form = count === 0 && message.zero ? 'zero' : plurals.select(count);
        message = message[form] || message.other;
    }
    return message.replace(/\{(\w+)\}/g, (_, name) => {
        if (!values || !Object.hasOwn(values, name) || values[name] == null) return fallback;
        return typeof values[name] === 'number' ? numbers.format(values[name]) : String(values[name]);
    });
}

export function uiDate(date, fields, timeZone) {
    if (!Number.isFinite(date?.getTime?.())) return uiText('common.missing');
    const key = JSON.stringify([fields, timeZone]);
    if (!formats.has(key)) {
        try {
            const format = new Intl.DateTimeFormat(locale, { ...fields, timeZone });
            if (formats.size >= 24) formats.clear();
            formats.set(key, format);
        } catch { return uiText('common.missing'); }
    }
    return formats.get(key).format(date);
}

export function relativeDays(days) {
    if (!Number.isFinite(days)) return uiText('common.missing');
    if (days === 0) return uiText('time.today');
    if (days === 1) return uiText('time.tomorrow');
    if (days === -1) return uiText('time.yesterday');
    return days < 14 ? relative.format(days, 'day') : relative.format(Math.floor(days / 7), 'week');
}
