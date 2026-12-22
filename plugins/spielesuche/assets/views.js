export const icon = (name) => `<i class="bi bi-${name}" aria-hidden="true"></i>`;

/**
 * Markup helpers shared by the page modules. Labels are HTML the caller
 * built; ids and values are escaped here.
 *
 * @param {Function} esc -> ui.helpers.escapeHtml.
 * @returns {{ button: Function, input: Function, check: Function, option: Function }}
 */
export function kit(esc) {
    const button = (action, label, id = '', color = 'secondary', extra = '') => {
        const disclosure = ['more', 'details'].includes(action) ? ' disclosure-toggle' : '';
        return `<button type="button" class="btn btn-sm btn-${color}${disclosure}" data-click="p:spielesuche:play" data-action="${action}" data-id="${esc(id)}"${extra}>${label}</button>`;
    };
    const input = (key, label, attrs = '') =>
        `<label class="flex-grow-1">${label}<input class="form-control" id="sg-${key}" ${attrs}></label>`;
    const check = (key, label, attrs = '') => `<label><input id="sg-${key}" type="checkbox" class="form-check-input" ${attrs}> ${label}</label>`;
    const option = (v, label) => `<option value="${esc(String(v))}">${esc(label)}</option>`;
    return { button, input, check, option };
}

export function presetInput(key, label, attrs) {
    return `<div class="sg-preset-field">
        <label>${label}<input class="form-control" id="sg-edit-${key}" ${attrs} aria-describedby="sg-edit-${key}-error"></label>
        <div id="sg-edit-${key}-error" class="sg-field-error" role="alert" hidden></div>
    </div>`;
}

export const DURATIONS = [['10m', '10 Minuten'], ['20m', '20 Minuten'], ['30m', '30 Minuten'], ['1h', '1 Stunde'], ['3h', '3 Stunden'], ['24h', '24 Stunden']];

export function layout({ button, input, check, option, admin }) {
    const nav = (key, label) => `<button type="button" class="btn btn-ghost" data-click="p:spielesuche:view"
        data-view="${key}" aria-controls="sg-${key}">${label}</button>`;
    const panel = (key, body) => `<section class="sg-panel" id="sg-${key}" tabindex="-1" hidden>${body}</section>`;
    const title = (symbol, text) => `<h3>${icon(symbol)}${text}</h3>`;
    const big = (action, label, color = 'secondary') => button(action, label, '', color).replace('btn btn-sm', 'btn');
    const choices = [['all', 'Alle'], ['active', 'Aktiv'], ['planned', 'Geplant'], ['free', 'Freie Plätze'], ['mine', 'Meine']]
        .map(([key, label]) => `<button type="button" class="chip" data-click="p:spielesuche:scope"
        data-scope="${key}" aria-pressed="${key === 'all'}">${label} <span></span></button>`)
        .join('');
    const dirty = 'data-input="p:spielesuche:dirty"';
    const styles = (key, attrs = '') => `<label>Spielstil<select class="form-select" id="sg-${key}style" ${attrs}>
        <option value="">Offen</option>${['Casual', 'Competitive', 'Anfänger'].map(v => option(v, v)).join('')}</select></label>`;
    const extraFields = key => `<div class="sg-pair">${input(key + 'language', 'Sprache', 'maxlength="30" placeholder="z. B. Deutsch"')}${styles(key)}</div>
        <div class="sg-pair" id="sg-${key}artwork" hidden>
            <label>Cover<select class="form-select" id="sg-${key}coverId"></select></label>
            <label>Banner<select class="form-select" id="sg-${key}bannerId"></select></label>
        </div>`;

    const board = `<div class="sg-stack">
        <div class="d-flex align-items-center gap-2">
            <label class="sg-search flex-grow-1">${icon('search')}<input class="form-control" type="search" id="sg-filter"
                aria-label="Runden filtern" placeholder="Spiel oder Plattform suchen" data-input="p:spielesuche:filter"></label>
            <button class="btn btn-icon btn-ghost" type="button" title="Aktualisieren" aria-label="Runden aktualisieren"
                data-click="p:spielesuche:play" data-action="refresh">${icon('arrow-clockwise')}</button>
        </div>
        <details class="sg-filter-options">
            <summary>Plattform, Sprache und Spielstil</summary>
            <div class="sg-criteria">
                ${input('filter-platform', 'Plattform', 'type="search" data-input="p:spielesuche:filter"')}
                ${input('filter-language', 'Sprache', 'type="search" data-input="p:spielesuche:filter"')}
                ${styles('filter-', 'data-change="p:spielesuche:filter"')}
            </div>
        </details>
        <div class="sg-actions">
            <div class="sg-scopes" role="group" aria-label="Runden filtern">${choices}</div>
            ${button('clear', 'Filter zurücksetzen', '', 'ghost', ' id="sg-clear" hidden')}
        </div>
        <section id="sg-ratings" class="sg-stack" aria-label="Runden bewerten"></section>
        <section id="sg-series" class="glass-card card-padded sg-box" aria-label="Deine wöchentliche Serie" hidden></section>
        <section id="sg-recent" class="sg-stack" aria-label="Eigene beendete Runden"></section>
        <div id="sg-live-notice" class="text-warning" role="status"></div>
        <div id="sg-games" class="sg-stack"><div class="skeleton" aria-label="Lädt"></div></div>
    </div>`;
    const quick = `<div class="glass-card card-padded sg-box sg-shortcuts">
        ${title('lightning-charge-fill', 'Schnellstart')}
        <input class="form-control" type="search" aria-label="Spielekatalog durchsuchen" id="sg-quick-search"
            data-input="p:spielesuche:searchGames" placeholder="Spiel suchen">
        <div id="sg-quick"></div>
        ${button('more', 'Alle Spiele anzeigen', '', 'secondary', ' aria-controls="sg-quick" aria-expanded="false"')}
    </div>`;
    const picker = (key, label, attrs) => `<div class="sg-stack">
        <div class="sg-actions" id="sg-${key}-selected"></div>
        ${input(key, label, 'type="search" autocomplete="off" maxlength="60" ' + attrs)}
        <div class="sg-actions" aria-live="polite" id="sg-${key}-results"></div>
    </div>`;
    const create = `<div>${big('back', icon('arrow-left') + ' Zurück zu den Runden', 'back')}</div>
    <div class="sg-layout">
        <div class="glass-card card-padded sg-box">
            ${title('controller', 'Neue Runde')}
            <label>Spielvorlage<select class="form-select" id="sg-preset" data-change="p:spielesuche:preset"></select></label>
            <div class="sg-pair">${input('game', 'Spiel', 'maxlength="60" placeholder="Name des Spiels" required')}
                ${input('platform', 'Plattform', 'maxlength="50" placeholder="z. B. PC"')}</div>
            <div class="sg-pair" id="sg-choices"></div>
            ${extraFields('')}
            <div class="sg-pair">
                ${input('size', 'Plätze inklusive dir', 'type="number" value="4" min="2" max="50"')}
                <label>Laufzeit<select id="sg-duration" class="form-select">${DURATIONS.map(([v, l]) => option(v, l)).join('')}</select></label>
            </div>
            <div class="sg-actions"><label><input id="sg-plan" type="checkbox" data-change="p:spielesuche:plan"> Später starten</label>${check('invite', 'Stammgruppe einladen')}<span id="sg-voice-option">${check('voice', 'Sprachraum')}</span></div>
            <div id="sg-schedule" class="sg-stack" hidden>
                ${input('start', 'Startzeit', 'type="datetime-local"')}
                ${check('weekly', 'Wöchentlich wiederholen', 'data-change="p:spielesuche:plan"')}
                <div id="sg-weekly-options" class="sg-stack" hidden>
                    <div class="sg-pair">
                        ${input('weeks', 'Anzahl der Termine', 'type="number" min="2" max="12" value="4"')}
                        ${input('series-zone', 'Zeitzone der Serie', 'maxlength="64" list="sg-zones"')}
                    </div>
                    <p>2 bis 12 Wochen zur selben Ortszeit. Die nächste Runde öffnet, sobald die vorherige endet. Eine Einladung gilt nur für den ersten Termin.</p>
                </div>
            </div>
            <datalist id="sg-zones"></datalist>
            <details id="sg-extra"><summary>Hinweise und Shoplink <span class="sg-muted" id="sg-extra-status"></span></summary><div class="sg-stack">
                ${input('note', 'Hinweise', 'maxlength="200"')}${input('shop', 'Shoplink', 'type="url" maxlength="400" placeholder="https://"')}
            </div></details>
            <div class="sg-actions sg-footer">${big('create', 'Runde starten', 'primary')}</div>
        </div>
        <aside class="sg-stack">
            ${quick}
            <div class="glass-card card-padded sg-box">
                ${title('bookmark', 'Meine Vorlagen')}
                <div id="sg-templates" class="sg-stack"></div><p id="sg-no-templates">Speichere hier bis zu drei Runden für später.</p>
                ${button('template', icon('arrow-counterclockwise') + ' Letzte Runde übernehmen')}
                <details id="sg-library"><summary>Als Vorlage speichern</summary><div class="sg-stack">
                    ${input('title', 'Name deiner Vorlage', 'maxlength="32"')}<div>${button('save', 'Vorlage speichern')}</div>
                </div></details>
            </div>
            ${admin ? button('fromDraft', icon('collection') + ' Als Spielvorlage für alle übernehmen') : ''}
        </aside>
    </div>`;

    const profile = `<div class="sg-pair">
        <div class="glass-card card-padded sg-box">
            ${title('person-circle', 'Mein Spielprofil')}
            <div class="sg-identity" id="sg-identity"></div>
            <div class="sg-figures" id="sg-summary"></div>
            <fieldset class="sg-stack"><legend>Gamertags</legend><div class="sg-pair" id="sg-tag-fields"></div></fieldset>
            <fieldset class="sg-actions"><legend>Sichtbar für andere</legend>
                ${check('showTags', 'Gamertags', 'data-change="p:spielesuche:dirty"')}${check('showStats', 'Statistik', 'data-change="p:spielesuche:dirty"')}</fieldset>
            <fieldset class="sg-stack"><legend>Farbe deiner Discord-Posts</legend>
                <div class="sg-swatches" id="sg-colors" role="group" aria-label="Farbe wählen"></div>
                <label class="sg-custom-color">Eigene Farbe <input type="color" id="sg-color" data-input="p:spielesuche:customColor"></label></fieldset>
        </div>
        <div class="sg-stack">
            <div class="glass-card card-padded sg-box">
                ${title('bell', 'Spielalarm')}
                <p>Du bekommst eine Discord-DM, wenn jemand eines dieser Spiele startet.</p>
                ${picker('watch', 'Spiel suchen oder hinzufügen · maximal 20', 'data-input="p:spielesuche:find"')}
            </div>
            <div class="glass-card card-padded sg-box">${title('people', 'Stammgruppe')}
                <p>Diese Mitglieder lädst du mit „Stammgruppe einladen“ zu deiner Runde ein.</p>
                ${picker('squad', 'Mitglied suchen · maximal 10', 'data-input="p:spielesuche:find"')}
            </div>
            <div class="glass-card card-padded sg-box">${title('clock', 'Meine Spielzeiten')}
                <p>Nur bestätigte Kontakte, die ebenfalls zustimmen, können dich als Vorschlag sehen. Deine Zeiten bleiben privat. Es geht keine Einladung raus.</p>
                ${check('share-times', 'Mit passenden Kontakten abgleichen', 'data-change="p:spielesuche:sharing"')}
                <div id="sg-time-settings" class="sg-stack" hidden>
                    <p>Jeweils bis zu zehn Einträge mit Kommas trennen.</p>
                    ${input('match-games', 'Spiele', 'maxlength="610" ' + dirty)}
                    ${input('match-platforms', 'Plattformen', 'maxlength="610" ' + dirty)}
                    ${input('match-languages', 'Sprachen', 'maxlength="610" ' + dirty)}
                    ${input('match-zone', 'Zeitzone deiner Spielzeiten', 'maxlength="64" list="sg-zones" ' + dirty)}
                    <p>Eine frühere Endzeit gilt für den nächsten Tag. Überschneidungen sind nicht möglich.</p>
                    <div class="sg-stack" id="sg-windows"></div>
                    ${button('addWindow', 'Zeitfenster hinzufügen', '', 'secondary', ' id="sg-more-windows"')}
                </div>
                <div id="sg-suggestions" class="sg-stack"></div>
            </div>
            <div class="glass-card card-padded sg-box" id="sg-role-card" hidden>${title('tag', 'Mitspieler-Rolle')}
                <p>Mit der Rolle wirst du bei neuen Runden in Discord erwähnt. Das gilt sofort.</p>
                <div class="sg-actions">${button('role', 'Rolle holen')}${button('unrole', 'Rolle abgeben', '', 'ghost')}</div>
            </div>
        </div>
    </div>
    <div class="sg-savebar"><span class="sg-muted" id="sg-dirty" aria-live="polite"></span>${big('saveProfile', icon('check2') + ' Profil speichern', 'primary')}</div>
    <details class="glass-card card-padded sg-box"><summary>Fehler oder Wunsch melden</summary><div class="sg-stack">
        ${input('kind', 'Typ')}${input('feedback', 'Beschreibung', 'maxlength="1800"')}<div>${button('feedback', 'Absenden')}</div>
    </div></details>`;

    const manage = admin ? `<div class="glass-card card-padded sg-box">
        <div class="sg-heading">
            <div>${title('collection', 'Spielvorlagen')}<p>Gemeinsame Vorlagen für den Schnellstart auf der Website und in Discord.</p></div>
            ${button('openCatalog', 'Vorlagen verwalten')}
        </div>
    </div>
    <div class="sg-pair">
        <div class="sg-stack">
            <div class="glass-card card-padded sg-box">${title('inbox', 'Meldungen')}<div id="sg-reports" class="sg-stack"></div></div>
            <div class="glass-card card-padded sg-box">${title('bar-chart', 'Statistik')}
                <div class="sg-actions"><label>Zeitraum<select class="form-select" id="sg-days">
                    ${[7, 30, 90].map((d) => option(d, d + ' Tage')).join('')}</select></label>${button('statistics', 'Statistik laden')}</div>
                <div id="sg-statistics" class="sg-stack"></div>
            </div>
        </div>
        <div class="sg-stack">
            <div class="glass-card card-padded sg-box">${title('shield-check', 'Mitglied sperren oder Daten verwalten')}
                <div class="sg-stack">
                    <div class="sg-actions" id="sg-target-chosen"></div>
                    ${input('target', 'Mitglied suchen', 'type="search" autocomplete="off" maxlength="60" data-input="p:spielesuche:findMember"')}
                    <div class="sg-actions" aria-live="polite" id="sg-target-results"></div>
                </div>
                ${input('reason', 'Grund der Sperre', 'maxlength="200"')}
                <div class="sg-actions">${button('manualBan', 'Mitglied sperren', '', 'danger-soft')}</div>
                <details><summary>Daten exportieren oder löschen</summary><div class="sg-stack">
                    <p>Für das ausgewählte Mitglied. Das Admin-Reset-Passwort ist erforderlich.</p>
                    <div class="sg-actions">${button('export', 'Daten exportieren')}${button('erase', 'Spieldaten löschen', '', 'danger-soft')}</div>
                </div></details>
            </div>
            <div class="glass-card card-padded sg-box">${title('slash-circle', 'Gesperrte Mitglieder')}<div id="sg-bans" class="sg-stack"></div></div>
        </div>
    </div>` : '';

    const catalog = admin ? `<div>${big('backAdmin', icon('arrow-left') + ' Zurück zur Verwaltung', 'back')}</div>
    <div class="glass-card card-padded sg-box">
        <div class="sg-heading">
            <h3 class="sg-section-title">${icon('collection')} Spielvorlagen <span id="sg-catalog-count"></span></h3>
            ${big('newPreset', icon('plus-lg') + ' Neue Vorlage', 'primary')}
        </div>
        <input type="search" class="form-control" id="sg-catalog-search" placeholder="Spiel oder Plattform suchen"
            aria-label="Spielvorlagen durchsuchen" data-input="p:spielesuche:searchCatalog">
        <div id="sg-catalog-list"></div>
    </div>` : '';

    const editor = admin ? `<div>${big('backPreset', icon('arrow-left') + ' <span id="sg-back-editor">Zurück zu den Vorlagen</span>', 'back')}</div>
    <div class="glass-card card-padded sg-box" data-input="p:spielesuche:checkPreset">
        <h3>${icon('collection')} <span id="sg-editor-heading"></span></h3>
        <p>Die Angaben gelten für neue Runden aller Mitglieder auf der Website und in Discord.</p>
        <div class="sg-pair">
            ${presetInput('game', 'Spiel', 'maxlength="60" required')}
            ${input('edit-platform', 'Plattform', 'maxlength="50" placeholder="z. B. PC"')}
            ${extraFields('edit-')}
            ${presetInput('size', 'Plätze', 'type="number" min="2" max="50" required')}
            <label>Laufzeit<select id="sg-edit-duration" class="form-select">${DURATIONS.map(([v, l]) => option(v, l)).join('')}</select></label>
            ${input('edit-note', 'Hinweise', 'maxlength="200"')}
            ${presetInput('shop', 'Shoplink (optional)', 'type="url" maxlength="400" placeholder="https://store.steampowered.com/…"')}
        </div>
        ${check('edit-voice', 'Sprachraum vorauswählen, wenn verfügbar')}
        <fieldset class="sg-stack sg-footer">
            <legend>Darstellung</legend>
            <div class="sg-pair">
                <div class="sg-stack">
                    <div class="sg-person">
                        <span id="sg-icon-preview"></span>
                        <span class="sg-person-name"><strong id="sg-icon-game"></strong><small id="sg-icon-name"></small></span>
                    </div>
                    <div><button type="button" class="btn btn-secondary disclosure-toggle" id="sg-icon-toggle" aria-expanded="false"
                        aria-controls="sg-icon-picker" data-click="p:spielesuche:toggleIcons">${icon('grid-3x3-gap')} Symbol auswählen</button></div>
                </div>
                <div class="sg-stack">
                    <div class="sg-swatches" id="sg-icon-colors" role="group" aria-label="Symbolfarbe wählen"></div>
                    <div class="sg-line">
                        <label class="sg-custom-color">Eigene Symbolfarbe <input type="color" id="sg-icon-color" data-input="p:spielesuche:iconColor"></label>
                        <button type="button" class="btn btn-sm btn-ghost" data-click="p:spielesuche:resetAppearance">Darstellung zurücksetzen</button>
                    </div>
                </div>
            </div>
            <div id="sg-icon-picker" class="sg-stack" hidden>
                <input type="search" class="form-control" id="sg-icon-search" aria-label="Symbole durchsuchen"
                    placeholder="Z. B. Rakete, Würfel oder bi-controller" data-input="p:spielesuche:searchIcons">
                <div class="sg-heading">
                    <span id="sg-icon-count" class="sg-muted" aria-live="polite"></span>
                    <div class="sg-line">
                        <button type="button" class="btn btn-sm btn-secondary" id="sg-icon-prev" aria-label="Vorherige Seite"
                            data-click="p:spielesuche:iconPage" data-step="-1">${icon('chevron-left')}</button>
                        <button type="button" class="btn btn-sm btn-secondary" id="sg-icon-next" aria-label="Nächste Seite"
                            data-click="p:spielesuche:iconPage" data-step="1">${icon('chevron-right')}</button>
                    </div>
                </div>
                <div id="sg-icon-grid" role="group" aria-label="Bootstrap Icons"></div>
            </div>
        </fieldset>
        <fieldset class="sg-stack sg-footer">
            <legend>Auswahlfelder</legend>
            <p>Bis zu drei Felder mit jeweils bis zu 25 Werten. Trenne die Werte mit Kommas.</p>
            <div id="sg-edit-options" class="sg-stack"></div>
            <div>${button('addOption', icon('plus-lg') + ' Auswahlfeld hinzufügen', '', 'secondary', ' id="sg-add-option"')}</div>
        </fieldset>
        <div class="alert alert-danger" id="sg-editor-error" role="alert" tabindex="-1" hidden></div>
        <div class="sg-heading sg-footer">
            <div class="sg-actions">${big('presetSave', 'Vorlage speichern', 'primary')}${big('cancelPreset', 'Abbrechen', 'ghost')}</div>
            ${button('presetDelete', 'Vorlage löschen', '', 'danger-soft', ' id="sg-delete-preset"')}
        </div>
    </div>` : '';

    return `<section id="sg-page">
        <header class="page-heading"><h2>Spielersuche</h2>
            <button type="button" class="btn btn-primary" id="sg-new" data-click="p:spielesuche:view" data-view="create" aria-controls="sg-create">${icon('plus-lg')} Neue Runde</button>
        </header>
        <div class="sg-toolbar">
            <nav id="sg-nav" aria-label="Spielersuche" class="sg-tabs">
                ${nav('board', 'Runden')}${nav('profile', 'Spielprofil')}${nav('ranking', 'Ranglisten')}
                ${admin ? nav('admin', 'Verwaltung') : ''}
            </nav>
        </div>
        ${panel('board', board)}${panel('create', create)}${panel('profile', profile)}
        ${panel('ranking', '<div class="sg-leaders" id="sg-leaders"></div>')}${admin ? panel('admin', manage) + panel('catalog', catalog) + panel('editor', editor) : ''}
        <dialog id="sg-manage" class="sg-dialog" aria-labelledby="sg-manage-title"><div id="sg-manage-body" class="sg-stack"></div></dialog>
    </section>`;
}
