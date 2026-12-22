// Markup of the board: round cards, rating cards and the manage dialog.
// Pure functions: data and ui.helpers in, HTML out.
import { icon, kit } from './views.js';

export function matchesRound(game, { term = '', platform = '', language = '', style }, now) {
    const includes = (text, query) => String(text || '').toLowerCase().includes(query.trim().toLowerCase());
    return Date.parse(game.end) > now && includes([game.game, game.platform, game.subtitle].join(' '), term) &&
        includes(game.platform, platform) && includes(game.language, language) && (!style || game.style === style);
}

function artwork(image, role, esc) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(image?.id)) return '';
    return `<img class="sg-${role}" src="/api/site/media/${image.id}/preview" loading="lazy" alt="${esc(image.alt)}">`;
}

const SYMBOLS = new Map([
    ['Apex Legends', ['crosshair', 'gold']],
    ['Minecraft', ['box', 'green']],
    ['Fortnite', ['lightning-charge-fill', 'blue']],
    ['League of Legends', ['shield-shaded', 'gold']],
    ['Valorant', ['bullseye', 'red']],
    ['Counter-Strike 2', ['crosshair', '']],
    ['Rocket League', ['car-front-fill', 'blue']],
    ['Stardew Valley', ['flower1', 'green']],
    ['Among Us', ['rocket-takeoff', 'red']]
]);

// Pick the more legible foreground based on the relative luminance of the background.
function foreground(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
        const c = parseInt(pair, 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#FFFFFF';
}

export function mark(name, preset) {
    const [symbol, tone] = SYMBOLS.get(name) || ['controller', ''];
    const glyph = icon(/^[a-z0-9-]+$/.test(preset?.icon || '') ? preset.icon : symbol);
    const color = preset?.iconColor;
    if (/^#[0-9a-f]{6}$/i.test(color)) {
        return `<span class="sg-mark" data-style-background="${color}" data-style-color="${foreground(color)}">${glyph}</span>`;
    }
    return `<span class="sg-mark${tone ? ' sg-' + tone : ''}">${glyph}</span>`;
}

const clock = (iso) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

/** "heute 20:00 Uhr", "morgen 20:00 Uhr" or "19.12., 20:00 Uhr". */
export function moment(iso, now, helpers) {
    const day = helpers.relativeDay(new Date(iso), new Date(now));
    const label = ['Heute', 'Morgen', 'Gestern'].includes(day)
        ? day.toLowerCase()
        : new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ',';
    return label + ' ' + clock(iso) + ' Uhr';
}

const person = (p, helpers, label, actions = '') =>
    `<li class="sg-person">${helpers.avatar({ name: p.name, url: p.avatar, size: 'sm' })}<span class="sg-person-name">${label}</span>${
        actions ? `<span class="sg-actions">${actions}</span>` : ''}</li>`;

export function draftAction(id, { canCreateEvents, canSubmitEvents, user, helpers }) {
    const esc = helpers.escapeHtml;
    if (canCreateEvents && user.isAdmin) return kit(esc).button('draftEvent', 'Evententwurf öffnen', id);
    if (canCreateEvents || canSubmitEvents) {
        const path = canCreateEvents ? 'event-management/new' : 'p/event-submissions';
        return `<a class="btn btn-sm btn-secondary" href="#${path}/spiel-${esc(encodeURIComponent(id))}">${canCreateEvents ? 'Evententwurf öffnen' : 'Event vorschlagen'}</a>`;
    }
    return '<p class="sg-muted">Für einen Eventvorschlag muss die Administration „Event einreichen“ aktivieren.</p>';
}

/**
 * One round on the board with a single main action for the viewer's role.
 *
 * @param {Object} g -> Round from /board.
 * @param {{ user: { id: string, isAdmin?: boolean }, helpers: Object, now: number, open?: boolean }} o
 * @returns {string} -> HTML of the card.
 */
export function gameCard(g, o) {
    const { escapeHtml: esc, avatar } = o.helpers;
    const { button } = kit(esc);
    const planned = Date.parse(g.start) > o.now;
    const host = g.host === o.user.id;
    const joined = g.players.some((p) => p.userId === o.user.id);
    const full = g.players.length >= g.size;
    const lead = g.players.find((p) => p.userId === g.host) || { name: 'Unbekannt' };
    let main;
    if (host) main = button('manage', icon('sliders') + ' Verwalten', g.id, 'primary');
    else if (joined) {
        main = `<span class="chip chip-sm chip-success">${icon('check2')} Dabei</span>` +
            button('leave', planned ? 'Abmelden' : 'Verlassen', g.id, 'ghost');
    } else if (full) main = '<span class="chip chip-sm">Voll</span>';
    else main = button('join', planned ? 'Voranmelden' : 'Beitreten', g.id, 'primary');
    const target = planned ? g.start : g.end;
    const day = o.helpers.relativeDay(new Date(target), new Date(o.now));
    const dayPart = day === 'Heute' ? (planned ? 'Heute · ' : '')
        : ['Morgen', 'Gestern'].includes(day) ? day + ' · '
        : new Date(target).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' · ';
    const when = (planned ? '' : 'Läuft bis ') + dayPart + clock(target) + ' Uhr';
    const more = g.players.length - 4;
    const stack = `<span class="avatar-stack" aria-hidden="true">${g.players.slice(0, 4).map((p) => avatar({ name: p.name, url: p.avatar, size: 'sm' })).join('')}${
        more > 0 ? `<span class="avatar avatar-sm avatar-more">+${more}</span>` : ''}</span>`;
    const left = g.size - g.players.length;
    const capacity = `<div class="capacity${full ? ' is-full' : left === 1 ? ' is-low' : ''}">
        <progress class="capacity-meter" max="${g.size}" value="${g.players.length}" aria-label="Belegte Plätze"></progress>
        <span class="capacity-text">${g.players.length}/${g.size} · ${esc(g.vacancy || '')}</span></div>`;
    const badge = g.spotlight ? `<span class="chip chip-sm chip-warning">${icon('star-fill')} Spotlight</span>` : '';
    const facts = (g.facts || []).map((f) => `<span class="chip chip-sm">${esc(f.name)} · ${esc(f.value)}</span>`).join('');
    const roster = [...g.players].sort((a, b) => Number(b.userId === g.host) - Number(a.userId === g.host));
    const people = roster.map((p) => person(p, o.helpers, `<strong>${esc(p.name)}</strong>${
        p.userId === g.host ? ' <span class="chip chip-sm chip-accent">Leitung</span>' : ''}${p.tags ? `<small>${esc(p.tags)}</small>` : ''}`)).join('');
    const span = new Date(g.start).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' – ' + clock(g.end) + ' Uhr';
    const tools = [
        facts && `<div class="sg-facts">${facts}</div>`,
        g.comment && `<p>${esc(g.comment)}</p>`,
        `<p class="sg-muted">${icon('calendar-event')} ${span}</p>`,
        g.shop && `<a rel="noopener noreferrer" target="_blank" href="${esc(g.shop)}">Zum Spiel ${icon('box-arrow-up-right')}</a>`,
        `<ul class="sg-people">${people}</ul>`,
        lead.stats && `<p class="sg-muted">${esc(lead.name)} leitete ${lead.stats.hosted} Runden und war ${lead.stats.joined}-mal dabei.</p>`,
        host && draftAction(g.id, o),
        `<div class="sg-actions">${host ? '' : button('report', icon('flag') + ' Melden', g.id, 'ghost')}${
            (o.user.isAdmin || o.canModerateGames) && !host ? button('manage', icon('shield') + ' Moderieren', g.id, 'ghost') : ''}</div>`
    ].filter(Boolean).join('');
    return `<article class="glass-card card-padded sg-box sg-game${g.spotlight ? ' sg-spotlight' : ''}" data-game="${esc(g.id)}">
        ${artwork(g.banner, 'banner', esc)}
        <header class="sg-heading"><div class="sg-name">${artwork(g.cover, 'cover', esc) || mark(g.game, o.preset)}<div><h5>${esc(g.game)}</h5>
            <span class="sg-muted">${esc(g.subtitle || g.platform || 'Alle Plattformen')}</span></div></div>${badge}</header>
        <div class="sg-meta">${icon(planned ? 'calendar-event' : 'clock')} ${when} · ${esc(lead.name)}</div>
        <div class="sg-roster">${stack}${capacity}</div>
        <div class="sg-heading sg-bottom"><div class="sg-actions">${main}</div>
            ${button('details', 'Details', g.id, 'secondary', ` aria-expanded="${!!o.open}" aria-controls="sg-tools-${esc(g.id)}"`)}</div>
        <div id="sg-tools-${esc(g.id)}" class="sg-tools"${o.open ? '' : ' hidden'}>${tools}</div>
    </article>`;
}

/**
 * Open ratings of one finished round: +1/−1 per fellow player, a chip once rated.
 *
 * @param {{ gameId: string, game: string, until: string, players: Array }} h -> history entry from /board.
 * @param {{ helpers: Object, now: number }} o
 * @returns {string}
 */
export function ratingCard(h, o) {
    const { escapeHtml: esc } = o.helpers;
    const { button } = kit(esc);
    const rows = h.players.map((p) => {
        const name = esc(p.name);
        const state = p.vote === 1 ? `<span class="chip chip-sm chip-success">${icon('hand-thumbs-up')} Positiv bewertet</span>`
            : p.vote === -1 ? `<span class="chip chip-sm chip-danger">${icon('hand-thumbs-down')} Negativ bewertet</span>`
            : button('up', icon('hand-thumbs-up') + ' +1', h.gameId + ':' + p.userId, 'secondary', ` aria-label="${name} positiv bewerten"`) +
              button('down', icon('hand-thumbs-down') + ' −1', h.gameId + ':' + p.userId, 'ghost', ` aria-label="${name} negativ bewerten"`);
        return person(p, o.helpers, `<strong>${name}</strong>`, state);
    }).join('');
    return `<article class="glass-card card-padded sg-box sg-rate" data-history="${esc(h.gameId)}">
        <header class="sg-heading"><h4>${icon('star-half')} Runde bewerten · ${esc(h.game)}</h4>
            <span class="sg-muted">bis ${moment(h.until, o.now, o.helpers)}</span></header>
        <p>Wie war das Zusammenspiel? Jede Person kannst du einmal bewerten.</p>
        <ul class="sg-people">${rows}</ul>
    </article>`;
}

const block = (heading, body) => `<section class="sg-stack sg-block"><h4>${heading}</h4>${body}</section>`;

/**
 * Content of the manage dialog. The host gets every control, an admin
 * removal, bans and closing. Closing asks in place: a second dialog on top
 * of a modal one would sit below it.
 *
 * @param {Object} g -> Round from /board.
 * @param {{ user: Object, helpers: Object, now: number, rooms?: boolean, spotlightReadyAt?: string|null, confirming?: boolean }} o
 * @returns {string}
 */
export function manageDialog(g, o) {
    const { escapeHtml: esc } = o.helpers;
    const { button } = kit(esc);
    const owner = g.host === o.user.id;
    const planned = Date.parse(g.start) > o.now;
    const parts = [`<header class="sg-heading"><h3 id="sg-manage-title">${icon(owner ? 'sliders' : 'shield')} ${esc(g.game)} ${owner ? 'verwalten' : 'moderieren'}</h3>
        ${button('closeDialog', icon('x-lg'), '', 'ghost', ' aria-label="Schließen"')}</header>
        <p class="sg-muted">${planned ? 'Start ' + moment(g.start, o.now, o.helpers) : 'Läuft bis ' + moment(g.end, o.now, o.helpers)} · ${g.players.length}/${g.size} Plätze</p>`];
    if (owner) {
        parts.push(block('Laufzeit verlängern', `<div class="sg-actions">${button('extend10', '+10 Min.', g.id)}${button('extend30', '+30 Min.', g.id)}${button('extend', '+1 Std.', g.id)}</div>`));
        parts.push(block('Spotlight', g.spotlight
            ? `<span class="chip chip-sm chip-warning">${icon('star-fill')} Aktiv bis ${clock(g.boostUntil)} Uhr</span>`
            : o.spotlightReadyAt
                ? `<p class="sg-muted">${icon('clock')} Wieder verfügbar ${moment(o.spotlightReadyAt, o.now, o.helpers)}</p>`
                : `<div>${button('spotlight', icon('star') + ' Eine Stunde hervorheben', g.id)}</div>`));
        if (o.rooms) {
            parts.push(block('Sprachraum', `<div>${g.voice === false
                ? button('voice', icon('mic') + ' Sprachraum öffnen', g.id)
                : button('endVoice', icon('mic-mute') + ' Sprachraum schließen', g.id)}</div>`));
        }
    }
    const listed = g.players.filter((p) => (owner ? p.userId !== g.host : p.userId !== o.user.id));
    const rows = listed.map((p) => person(p, o.helpers, `<strong>${esc(p.name)}</strong>`,
        (p.userId !== g.host ? button('kick', 'Entfernen', g.id + ':' + p.userId, 'ghost') : '') +
        (!owner && o.user.isAdmin ? button('ban', 'Sperren', p.userId, 'danger-soft') : ''))).join('');
    parts.push(block('Teilnehmer', rows ? `<ul class="sg-people">${rows}</ul>` : '<p class="sg-muted">Noch niemand dabei.</p>'));
    parts.push(`<section class="sg-stack sg-danger"><h4>Gefahrenbereich</h4>${o.confirming
        ? `<p><strong>„${esc(g.game)}“ für alle beenden?</strong> Die Suche wird geschlossen.</p>
           <div class="sg-actions">${button('cancelClose', 'Abbrechen', g.id, 'ghost')}${button('confirmClose', 'Ja, Runde beenden', g.id, 'danger')}</div>`
        : `<div>${button('close', icon('stop-circle') + ' Runde beenden', g.id, 'danger-soft')}</div>`}</section>`);
    return parts.join('');
}
