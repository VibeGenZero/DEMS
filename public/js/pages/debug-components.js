/**
 * Styleguide part "Komponenten" (#debug): one block per component of
 * public/css/components.css, with every variant and its class names.
 * All texts are fixed examples, no user data.
 */
import { registerActions } from '../core/actions.js';
import { avatar, dialogFooter, emptyState, fieldHint, loadError, statusChip, tableSkeleton } from '../core/components.js';
import { renderCapacity, renderDateTile } from '../events/cards.js';
import { showConfirmDialog, showToast, TOAST_ICONS } from '../core/ui.js';

// Long German words show what happens when a label does not fit
const LONG_LABEL = 'Mittwochs-Raid der Schattenfestung für Fortgeschrittene';
const TOAST_TEXTS = {
    success: 'Du bist angemeldet.',
    danger: 'Anmeldung fehlgeschlagen.',
    warning: 'Das Event ist fast voll.',
    info: 'Neue Version verfügbar.'
};

const block = (id, title, classes, body) => `
    <section class="sg-block" id="sg-${id}">
        <h5 class="sg-section-title">${title} <code class="sg-classes">${classes}</code></h5>
        <div class="glass-card p-4 mb-4">${body}</div>
    </section>`;
const row = (label, content) => `<div class="sg-row"><div class="sg-label">${label}</div><div class="sg-samples">${content}</div></div>`;

function densityBlock() {
    const sample = (value, label) => `
        <div class="col-md-6" data-density="${value}">
            <h6>${label}</h6>
            <div class="glass-card card-padded">
                <label class="form-label" for="sg-event-${value}">Eventname</label>
                <input class="form-control mb-2" id="sg-event-${value}" value="Spieleabend">
                <button type="button" class="btn btn-secondary" data-click="sgShowDialog">Dialog öffnen</button>
                <table class="data-table mt-2" aria-label="Termine (${label})">
                    <thead><tr><th scope="col">Tag</th><th scope="col">Beginn</th></tr></thead>
                    <tbody><tr><td>Freitag</td><td>19 Uhr</td></tr><tr><td>Samstag</td><td>21 Uhr</td></tr></tbody>
                </table>
            </div>
        </div>`;
    return block('density', 'Dichte und Tastaturfokus', 'data-density="comfortable" | "compact"', `
        <div class="row g-3">${sample('comfortable', 'Komfort')}${sample('compact', 'Kompakt')}</div>
        <p class="text-secondary mt-3 mb-0">Mit der Tab-Taste kannst du den Fokusrahmen prüfen. Auf Touchscreens bleiben Eingabefelder und Buttons gleich groß.</p>`);
}

function buttonBlock() {
    const variants = ['btn-primary', 'btn-secondary', 'btn-ghost', 'btn-danger', 'btn-danger-soft', 'btn-discord'];
    return block('button', 'Button', '.btn + .btn-primary | -secondary | -ghost | -danger | -danger-soft | -discord', [
        row('Varianten', variants.map(variant => `<button type="button" class="btn ${variant}">${variant}</button>`).join('')),
        row('Größen', `
            <button type="button" class="btn btn-primary btn-sm">btn-sm · 32</button>
            <button type="button" class="btn btn-primary">Standard · 40</button>
            <button type="button" class="btn btn-primary btn-lg">btn-lg · 48</button>`),
        row('Mit Symbol', `
            <button type="button" class="btn btn-primary"><i class="bi bi-plus-lg me-2"></i>Event anlegen</button>
            <button type="button" class="btn btn-ghost btn-icon" title="Mehr"><i class="bi bi-three-dots"></i></button>`),
        row('Deaktiviert', variants.map(variant => `<button type="button" class="btn ${variant}" disabled>${variant}</button>`).join('')),
        row('Langer Text', `<button type="button" class="btn btn-secondary">${LONG_LABEL}</button>`)
    ].join(''));
}

function cardBlock() {
    return block('card', 'Karte', '.glass-card, klickbar mit .is-clickable, a oder data-click', `
        <div class="row g-3">
            <div class="col-md-6">
                <div class="glass-card is-clickable p-4">
                    <div class="fw-semibold mb-1">Raid: Nachtfestung</div>
                    <small class="text-muted">Klickbar: reagiert aufs Überfahren</small>
                </div>
            </div>
            <div class="col-md-6">
                <div class="glass-card p-4">
                    <div class="fw-semibold mb-1">Statistik</div>
                    <small class="text-muted">Statisch: bleibt ruhig</small>
                </div>
            </div>
        </div>`);
}

function chipBlock() {
    const statuses = [['', 'Entwurf'], ['chip-warning', 'Ausstehend'], ['chip-success', 'Angenommen'], ['chip-danger', 'Abgelehnt'], ['chip-info', 'Warteliste'], ['chip-accent', 'Raid']];
    const filters = ['Alle', 'Raid', 'Dungeon', 'Social'];
    return block('chip', 'Chip', '.chip + .chip-success | -warning | -danger | -info | -accent, .chip-sm', [
        row('Status', statuses.map(([variant, label]) => `<span class="chip ${variant}">${label}</span>`).join('')),
        row('Klein', statuses.map(([variant, label]) => `<span class="chip chip-sm ${variant}">${label}</span>`).join('')),
        row('Filter', filters.map((label, index) => `<button type="button" class="chip${index === 0 ? ' active' : ''}">${label}</button>`).join('')),
        row('Alte Namen', `
            <span class="badge-pill status-accepted">badge-pill</span>
            <span class="category-pill">category-pill</span>
            <span class="event-status-badge event-status-active">event-status-badge</span>
            <span class="event-category-tag">event-category-tag</span>
            <span class="event-category-tag d-inline-block">mit d-inline-block</span>`),
        row('Langer Text', `<span class="chip chip-info">${LONG_LABEL} ${LONG_LABEL}</span>`)
    ].join(''));
}

function tabsBlock() {
    const tabs = [['drafts', 'Entwürfe', 2], ['active', 'Aktiv', 5], ['archive', 'Archiv', 12]];
    const many = ['Übersicht', 'Anmeldungen', 'Warteliste', 'Aufstellung', 'Kommentare', 'Ankündigungen', 'Protokoll', 'Einstellungen'];
    return block('tabs', 'Tabs', '.nav.nav-pills mit .nav-link, Zähler als .chip.chip-sm', [
        row('Segmente', `
            <ul class="nav nav-pills" role="tablist">${tabs.map(([id, label, count]) => `
                <li class="nav-item" role="presentation">
                    <button type="button" class="nav-link${id === 'active' ? ' active' : ''}" data-bs-toggle="pill" data-bs-target="#sg-tab-${id}" role="tab">${label} <span class="chip chip-sm">${count}</span></button>
                </li>`).join('')}
            </ul>`),
        `<div class="tab-content mb-3">${tabs.map(([id, label]) => `
            <div class="tab-pane fade${id === 'active' ? ' show active' : ''}" id="sg-tab-${id}" role="tabpanel"><small class="text-muted">Inhalt von „${label}“</small></div>`).join('')}
        </div>`,
        row('Viele Einträge', `
            <ul class="nav nav-pills">${many.map((label, index) => `
                <li class="nav-item"><button type="button" class="nav-link${index === 0 ? ' active' : ''}">${label}</button></li>`).join('')}
            </ul>`)
    ].join(''));
}

function dialogBlock() {
    return block('dialog', 'Dialog', '.modal mit .modal-content, -header, -body, dialogFooter({ cancelLabel, action })', `
        <div class="modal sg-modal-static mb-3" tabindex="-1">
            <div class="modal-dialog">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">Event löschen?</h5>
                        <button type="button" class="btn-close" aria-label="Schließen"></button>
                    </div>
                    <div class="modal-body">„Raid: Nachtfestung“ und alle 14 Anmeldungen werden endgültig entfernt.</div>
                    ${dialogFooter({ action: '<button type="button" class="btn btn-danger">Löschen</button>' })}
                </div>
            </div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-click="sgShowDialog">Echten Dialog öffnen</button>`);
}

function toastBlock() {
    const types = Object.keys(TOAST_TEXTS);
    return block('toast', 'Toast', "showToast(text, 'success' | 'danger' | 'warning' | 'info')", [
        row('Typen', types.map(type => `
            <div class="toast show toast-${type}" role="status">
                <div class="d-flex align-items-center">
                    <i class="toast-icon bi ${TOAST_ICONS[type]} ms-3"></i>
                    <div class="toast-body">${TOAST_TEXTS[type]}</div>
                </div>
            </div>`).join('')),
        row('Auslösen', `
            <button type="button" class="btn btn-secondary btn-sm" data-click="sgShowToast" data-type="success">success</button>
            <button type="button" class="btn btn-secondary btn-sm" data-click="sgShowToast" data-type="danger">danger</button>
            <button type="button" class="btn btn-secondary btn-sm" data-click="sgShowToast" data-type="warning">warning</button>
            <button type="button" class="btn btn-secondary btn-sm" data-click="sgShowToast" data-type="info">info</button>`)
    ].join(''));
}

function emptyStateBlock() {
    const refresh = '<button type="button" class="btn btn-secondary btn-sm" data-click="sgShowToast" data-type="info">Aktualisieren</button>';
    return block('empty-state', 'Leerzustand', 'emptyState({ icon, title, text, action })', `
        <div class="row g-3">
            <div class="col-md-6">${emptyState({ icon: 'calendar-x', title: 'Noch keine Events', text: 'Sobald ein Event geplant ist, erscheint es hier.', action: refresh })}</div>
            <div class="col-md-6">${emptyState({ title: 'Keine Treffer' })}</div>
        </div>`);
}

function skeletonBlock() {
    return block('skeleton', 'Skeleton', '.skeleton + -text | -title | -img | -chip | -avatar', [
        row('Bausteine', `
            <div class="skeleton skeleton-avatar"></div>
            <div class="skeleton skeleton-chip"></div>
            <div class="skeleton skeleton-chip"></div>`),
        `<div class="glass-card p-0">
            <div class="skeleton skeleton-img"></div>
            <div class="skeleton-card-body p-4">
                <div>
                    <div class="skeleton skeleton-title mb-3"></div>
                    <div class="skeleton skeleton-text"></div>
                    <div class="skeleton skeleton-text is-short"></div>
                </div>
                <div class="d-flex gap-2 mt-3">
                    <div class="skeleton skeleton-chip"></div>
                    <div class="skeleton skeleton-chip"></div>
                </div>
            </div>
        </div>`
    ].join(''));
}

function feedbackBlock() {
    return block('feedback', 'Hinweise und Fehler', 'fieldHint · markFieldError · statusChip · tableSkeleton · loadError', `
        <div class="row g-3">
            <div class="col-md-6">
                <label for="sg-reminder" class="form-label">Erinnerungen</label>
                <input class="form-control" id="sg-reminder" value="24, 1" aria-describedby="sg-reminder-hint">
                ${fieldHint('sg-reminder-hint', 'Gib die Stunden vor dem Event an. Trenne mehrere Werte mit Kommas.')}
            </div>
            <div class="col-md-6">
                <label for="sg-deadline" class="form-label">Anmeldeschluss</label>
                <input class="form-control is-invalid" id="sg-deadline" value="Mittwoch, 22 Uhr" aria-invalid="true" aria-describedby="sg-deadline-error">
                ${fieldHint('sg-deadline-error', 'Wähle einen Anmeldeschluss vor dem Ende des Events.', { invalid: true })}
            </div>
        </div>
        <div class="mt-3">${row('Eventstatus', statusChip('Läuft gerade', { tone: 'danger', icon: 'broadcast' }) + statusChip('Vorbei'))}</div>
        <div class="my-3">${tableSkeleton({ label: 'Events werden geladen …', rows: 1 })}</div>
        ${loadError({
            title: 'Anmeldungen konnten nicht geladen werden',
            text: 'Versuche es noch einmal. Deine Suche und Sortierung bleiben erhalten.',
            action: '<button type="button" class="btn btn-secondary btn-sm" data-click="sgRetryList">Erneut versuchen</button>'
        })}`);
}

function avatarBlock() {
    const sizes = ['sm', undefined, 'lg', 'xl'];
    const name = 'Lyonel Berzen';
    return block('avatar', 'Avatar', 'avatar({ url, name, size }) → .avatar + .avatar-sm | -lg | -xl', [
        row('Bild', sizes.map(size => avatar({ url: '/logo.svg', name, size })).join('')),
        row('Initialen', sizes.map(size => avatar({ name, size })).join('')),
        // The address answers with the app page, so the image fails and the fallback shows
        row('Bild fehlt', avatar({ url: '/img/kein-bild.png', name, size: 'lg' }) + avatar({ url: '/img/kein-bild.png', name: 'Mo', size: 'lg' })),
        row('Stapel', `<div class="avatar-stack">${avatar({ url: '/logo.svg', name })}${avatar({ name: 'Mara Klein' })}${avatar({ name: 'Tom Sommer' })}<span class="avatar avatar-more">+3</span></div>`)
    ].join(''));
}

function dateTileBlock() {
    // Fixed example dates; "now" is Saturday afternoon
    const now = new Date(2026, 9, 10, 15, 0);
    const at = (day, hour, minute = 0) => ({ startDate: new Date(2026, 9, day, hour, minute).toISOString() });
    return block('date-tile', 'Datums-Kachel', 'renderDateTile(event, now) → .date-tile, .is-live', [
        row('Kommend', renderDateTile(at(11, 19), now) + renderDateTile(at(15, 20), now) + renderDateTile(at(31, 18), now)),
        row('Läuft gerade', renderDateTile(at(10, 14, 30), now))
    ].join(''));
}

function capacityBlock() {
    const sample = (currentParticipants, maxParticipants) => `<div class="sg-capacity-sample">${renderCapacity({ currentParticipants, maxParticipants })}</div>`;
    return block('capacity', 'Plätze-Balken', 'renderCapacity(event) → .capacity, .is-low ab 80 %, .is-full', [
        row('Frei', sample(5, 20)),
        row('Fast voll', sample(8, 10)),
        row('Ausgebucht', sample(5, 5)),
        row('Unbegrenzt', sample(3, 0))
    ].join(''));
}

function dataTableBlock() {
    const head = (label, sort, icon) => `<th scope="col" aria-sort="${sort}"><button type="button" class="data-table-sort">${label}<i class="bi bi-${icon}" aria-hidden="true"></i></button></th>`;
    const actions = (label, className = 'btn-secondary') => `<td class="data-table-actions"><div class="data-table-buttons"><button type="button" class="btn btn-sm ${className}">${label}</button><button type="button" class="btn btn-sm btn-ghost btn-icon" aria-label="Weitere Aktionen"><i class="bi bi-three-dots"></i></button></div></td>`;
    return block('data-table', 'Tabelle', '.data-table mit .data-table-sort, -title, -meta, -actions, -buttons; Zeilen .is-sub, .is-muted', `
        <table class="data-table">
            <thead><tr>${head('Event', 'none', 'arrow-down-up')}${head('Termin', 'ascending', 'arrow-up')}<th scope="col" class="data-table-actions">Aktionen</th></tr></thead>
            <tbody>
                <tr><td><button type="button" class="data-table-title">${LONG_LABEL}</button><div class="data-table-meta">Raid · Rolle nötig · Sofort bestätigt</div></td><td>Mi., 14. Okt. · 20:00<div class="data-table-meta">in 4 Tagen</div></td>${actions('Anmeldungen · 2 offen', 'btn-primary')}</tr>
                <tr class="is-sub"><td>Termin 2 von 3</td><td>Mi., 21. Okt. · 20:00<div class="data-table-meta">in 11 Tagen</div></td>${actions('Anmeldungen')}</tr>
                <tr class="is-muted"><td><button type="button" class="data-table-title">Retro-Spieleabend</button> <span class="chip chip-sm">Vorbei</span><div class="data-table-meta">Gaming · Offen · Sofort bestätigt</div></td><td>So., 4. Okt. · 19:00<div class="data-table-meta">vor 6 Tagen</div></td>${actions('Archivieren')}</tr>
            </tbody>
        </table>`);
}

function menuBlock() {
    const item = (icon, label, className = '') => `<li><button type="button" class="dropdown-item${className}"><i class="bi bi-${icon} me-2" aria-hidden="true"></i>${label}</button></li>`;
    // Shown open and in the flow of the page; a real menu opens from a button with data-bs-toggle="dropdown"
    return block('menu', 'Menü', '.dropdown-menu mit .dropdown-item, .dropdown-header, .dropdown-divider; .dropdown-item.is-danger', `
        <ul class="dropdown-menu show position-static d-inline-block">
            ${item('pencil', 'Bearbeiten')}
            ${item('copy', 'Duplizieren')}
            <li><hr class="dropdown-divider"></li>
            <li><h6 class="dropdown-header">Status</h6></li>
            ${item('archive', 'Archivieren')}
            <li><hr class="dropdown-divider"></li>
            ${item('trash', 'Löschen …', ' is-danger')}
        </ul>`);
}

function helpersBlock() {
    const icon = (size) => `<i class="bi bi-calendar-event${size ? ` ${size}` : ''}"></i>`;
    return block('helpers', 'Hilfsklassen', '.is-hidden, .icon-lg, .icon-xl, .icon-2xl, .cursor-pointer, .glass-card.is-tinted', [
        row('Icon-Größen', ['', 'icon-lg', 'icon-xl', 'icon-2xl'].map(icon).join('')),
        row('Getönte Karte', '<div class="glass-card is-tinted p-3">Optionsgruppen im Event-Assistenten, Check-in</div>'),
        row('Startzustand', `<small class="text-secondary">Markup trägt kein <code>style</code>-Attribut, die CSP verbietet es. Was versteckt startet, bekommt
            <code>.is-hidden</code>; Skripte zeigen es mit <code>showElement()</code> oder <code>element.style.display</code>. Werte, die erst zur Laufzeit feststehen,
            stehen in <code>data-style-*</code>, <code>applyStyleData()</code> setzt sie.</small>`)
    ].join(''));
}

function settingsNavBlock() {
    const entry = (label, subtitle, icon, { current = false, changed = false } = {}) => `
        <a class="settings-nav-item" href="#debug"${current ? ' aria-current="page"' : ''}>
            <i class="bi ${icon}" aria-hidden="true"></i>
            <span class="settings-nav-text"><span class="settings-nav-label">${label}</span><span class="settings-nav-sub">${subtitle}</span></span>
            <span class="settings-nav-dot${changed ? '' : ' is-hidden'}"><span class="visually-hidden">ungespeicherte Änderungen</span></span>
        </a>`;
    return block('settings-nav', 'Einstellungs-Navigation', '.settings-layout > .settings-nav + .settings-panels | .settings-nav-item [aria-current="page"] | .settings-nav-dot', `
        <div class="settings-layout">
            <nav class="settings-nav" aria-label="Beispiel-Kategorien">
                ${entry('Übersicht', 'Version, Status', 'bi-speedometer2', { current: true })}
                ${entry('Discord', 'Bot, Rollen, Kanäle', 'bi-discord', { changed: true })}
                ${entry('Server', 'Adresse, Zeitzone', 'bi-hdd-network')}
            </nav>
            <div class="settings-panels"><section class="settings-panel"><h3 class="settings-panel-title">Übersicht</h3>
                <p class="text-secondary mb-0">Eine Kategorie pro Ansicht. Der Punkt zeigt ungespeicherte Änderungen. Unter 992 px wird die Liste zur scrollbaren Zeile.</p>
            </section></div>
        </div>`);
}

function assistantBlock() {
    // Static copy of the event page bubble (events/assistant.js): .is-static keeps it in the flow
    const chips = ['Wann geht es los?', 'Was sind die Regeln?', 'Darf ich mitmachen?']
        .map(question => `<button type="button" class="chip chip-sm">${question}</button>`).join('');
    return block('assistant', 'Event-Assistent', '.assistant (.is-static nur hier) > .assistant-teaser, .assistant-fab, .assistant-panel; .assistant-message.is-bot | .is-user | .is-warning, .assistant-source', `
        <div class="assistant is-static">
            <div class="assistant-teaser">
                <button type="button" class="btn-close assistant-teaser-close" aria-label="Hinweis schließen"></button>
                <strong class="assistant-teaser-name">Event-Assistent</strong>
                <span>Fragen zum Event? Frag mich einfach.</span>
            </div>
            <button type="button" class="assistant-fab" aria-label="Event-Assistent öffnen" aria-expanded="true"><i class="bi bi-chat-dots" aria-hidden="true"></i></button>
            <section class="assistant-panel" aria-label="Event-Assistent (Beispiel)">
                <header class="assistant-head">
                    <span class="assistant-head-icon" aria-hidden="true"><i class="bi bi-stars"></i></span>
                    <div class="assistant-head-text"><strong>Event-Assistent</strong><small class="assistant-head-event">Antwortet zu: ${LONG_LABEL}</small></div>
                    <button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="Schließen"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
                </header>
                <div class="assistant-messages">
                    <div class="assistant-message is-bot">Hi! Ich beantworte Fragen zu diesem Event. Was möchtest du wissen?</div>
                    <div class="assistant-message is-user">Welche Rolle brauche ich?</div>
                    <div class="assistant-message is-bot"><p>Du brauchst die Rolle <strong>Raider</strong>. Die hast du schon, du kannst dich also direkt anmelden.</p><span class="chip chip-sm chip-accent assistant-source"><i class="bi bi-journal-text" aria-hidden="true"></i>Quelle: Teilnahmebedingungen</span></div>
                    <div class="assistant-message is-user">Und wann startet es?</div>
                    <div class="assistant-message is-bot is-warning">Du hast in dieser Stunde schon viele Fragen gestellt.</div>
                    <div class="assistant-message is-bot"><span class="assistant-typing" aria-hidden="true"><span></span><span></span><span></span></span></div>
                </div>
                <div class="assistant-suggestions">${chips}</div>
                <div class="assistant-form">
                    <input type="text" class="form-control assistant-input" placeholder="Frage eingeben …" aria-label="Frage (Beispiel)">
                    <button type="button" class="btn btn-primary btn-icon assistant-send" aria-label="Frage senden"><i class="bi bi-arrow-right" aria-hidden="true"></i></button>
                </div>
                <p class="assistant-note">KI-Antworten können Fehler enthalten. Im Zweifel gilt die Eventbeschreibung.</p>
            </section>
        </div>`);
}

/**
 * Render one block per component.
 *
 * @param {Element} container -> #sg-components.
 * @returns {void}
 */
export function renderDebugComponents(container) {
    container.innerHTML = [
        densityBlock(), buttonBlock(), cardBlock(), chipBlock(), tabsBlock(), dialogBlock(),
        toastBlock(), emptyStateBlock(), skeletonBlock(), feedbackBlock(), avatarBlock(), dateTileBlock(), capacityBlock(),
        dataTableBlock(), menuBlock(), settingsNavBlock(), assistantBlock(), helpersBlock()
    ].join('');
}

registerActions({
    sgRetryList: () => showToast('Die Anmeldungen sind wieder verfügbar.', 'success'),
    sgShowDialog: () => showConfirmDialog('„Raid: Nachtfestung“ und alle 14 Anmeldungen werden endgültig entfernt.', 'Löschen'),
    sgShowToast: (el) => showToast(TOAST_TEXTS[el.dataset.type] || 'Hinweis', el.dataset.type)
});
