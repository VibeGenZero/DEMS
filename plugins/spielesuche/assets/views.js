export const icon = (name) => `<i class="bi bi-${name}" aria-hidden="true"></i>`;

/**
 * Markup helpers shared by the page modules. Labels are HTML the caller
 * built; ids and values are escaped here.
 *
 * @param {Function} esc -> ui.helpers.escapeHtml.
 * @returns {{ button: Function, input: Function, check: Function, option: Function }}
 */
export function kit(esc) {
    const button = (action, label, id = '', color = 'secondary', extra = '') =>
        `<button type="button" class="btn btn-sm btn-${color}" data-click="p:spielesuche:play" data-action="${action}" data-id="${esc(id)}"${extra}>${label}</button>`;
    const input = (key, label, attrs = '') =>
        `<label class="flex-grow-1">${label}<input class="form-control" id="sg-${key}" ${attrs}></label>`;
    const check = (key, label, attrs = '') => `<label><input id="sg-${key}" type="checkbox" ${attrs}> ${label}</label>`;
    const option = (v, label) => `<option value="${esc(String(v))}">${esc(label)}</option>`;
    return { button, input, check, option };
}

const DURATIONS = [['10m', '10 Minuten'], ['20m', '20 Minuten'], ['30m', '30 Minuten'], ['1h', '1 Stunde'], ['3h', '3 Stunden'], ['24h', '24 Stunden']];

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

    const board = `<div class="sg-stack">
        <div class="d-flex align-items-center gap-2">
            <label class="sg-search flex-grow-1">${icon('search')}<input class="form-control" type="search" id="sg-filter"
                aria-label="Runden filtern" placeholder="Spiel oder Plattform suchen" data-input="p:spielesuche:filter"></label>
            <button class="btn btn-icon btn-ghost" type="button" title="Aktualisieren" aria-label="Runden aktualisieren"
                data-click="p:spielesuche:play" data-action="refresh">${icon('arrow-clockwise')}</button>
        </div>
        <div class="sg-scopes" role="group" aria-label="Runden filtern">${choices}</div>
        <section id="sg-ratings" class="sg-stack" aria-label="Runden bewerten"></section>
        <div id="sg-games" class="sg-stack"><div class="skeleton" aria-label="Lädt"></div></div>
    </div>`;
    const quick = `<div class="card sg-box sg-shortcuts">
        ${title('lightning-charge-fill', 'Schnellstart')}
        <input class="form-control" type="search" aria-label="Spielekatalog durchsuchen" id="sg-quick-search"
            data-input="p:spielesuche:searchGames" placeholder="Spiel suchen">
        <div id="sg-quick"></div>
        ${button('more', 'Alle Spiele anzeigen', '', 'ghost')}
    </div>`;
    const picker = (key, label, attrs) => `<div class="sg-stack">
        <div class="sg-actions" id="sg-${key}-selected"></div>
        ${input(key, label, 'type="search" autocomplete="off" maxlength="60" ' + attrs)}
        <div class="sg-actions" aria-live="polite" id="sg-${key}-results"></div>
    </div>`;
    const create = `<div class="sg-layout">
        <div class="card sg-box">
            ${title('controller', 'Neue Runde')}
            <label>Spielvorlage<select class="form-select" id="sg-preset" data-change="p:spielesuche:preset"></select></label>
            <div class="sg-pair">${input('game', 'Spiel', 'maxlength="60" placeholder="Name des Spiels" required')}
                ${input('platform', 'Plattform', 'maxlength="50" placeholder="z. B. PC"')}</div>
            <div class="sg-pair" id="sg-choices"></div>
            <div class="sg-pair">
                ${input('size', 'Plätze inklusive dir', 'type="number" value="4" min="2" max="50"')}
                <label>Laufzeit<select id="sg-duration" class="form-select">${DURATIONS.map(([v, l]) => option(v, l)).join('')}</select></label>
            </div>
            <div class="sg-actions"><label><input id="sg-plan" type="checkbox" data-change="p:spielesuche:plan"> Später starten</label>${check('invite', 'Stammgruppe einladen')}<span id="sg-voice-option">${check('voice', 'Sprachraum')}</span></div>
            <div id="sg-schedule" hidden>${input('start', 'Startzeit', 'type="datetime-local"')}</div>
            <details id="sg-extra"><summary>Hinweise und Shoplink <span class="sg-muted" id="sg-extra-status"></span></summary><div class="sg-stack">
                ${input('note', 'Hinweise', 'maxlength="200"')}${input('shop', 'Shoplink', 'type="url" maxlength="400" placeholder="https://"')}
            </div></details>
            <div class="sg-actions sg-footer">${big('create', 'Runde starten', 'primary')}${big('back', 'Zurück zu den Runden', 'ghost')}</div>
        </div>
        <aside class="sg-stack">
            ${quick}
            <div class="card sg-box">
                ${title('bookmark', 'Meine Vorlagen')}
                <div id="sg-templates" class="sg-stack"></div><p id="sg-no-templates">Speichere hier bis zu drei Runden für später.</p>
                ${button('template', icon('arrow-counterclockwise') + ' Letzte Runde übernehmen')}
                <details id="sg-library"><summary>Als Vorlage speichern</summary><div class="sg-stack">
                    ${input('title', 'Name deiner Vorlage', 'maxlength="32"')}<div>${button('save', 'Vorlage speichern')}</div>
                </div></details>
            </div>
            ${admin ? `<details class="card sg-box" id="sg-editor"><summary>Spielekatalog bearbeiten</summary><div class="sg-stack">
                <p>Verwendet die Angaben der aktuellen Runde für alle Mitglieder.</p>
                ${input('catalog', 'Optionen', 'placeholder="Modus: Solo, Duo"')}
                <div class="sg-actions">${button('presetSave', 'Spiel speichern')}${button('presetDelete', 'Aus Katalog löschen', '', 'danger-soft')}</div>
            </div></details>` : ''}
        </aside>
    </div>`;

    const profile = `<div class="sg-pair">
        <div class="card sg-box">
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
            <div class="card sg-box">
                ${title('bell', 'Spielalarm')}
                <p>Du bekommst eine Discord-DM, wenn jemand eines dieser Spiele startet.</p>
                ${picker('watch', 'Spiel suchen oder hinzufügen · maximal 20', 'data-input="p:spielesuche:find"')}
            </div>
            <div class="card sg-box">${title('people', 'Stammgruppe')}
                <p>Diese Mitglieder lädst du mit „Stammgruppe einladen“ zu deiner Runde ein.</p>
                ${picker('squad', 'Mitglied suchen · maximal 10', 'data-input="p:spielesuche:find"')}
            </div>
            <div class="card sg-box" id="sg-role-card" hidden>${title('tag', 'Mitspieler-Rolle')}
                <p>Mit der Rolle wirst du bei neuen Runden in Discord erwähnt. Das gilt sofort.</p>
                <div class="sg-actions">${button('role', 'Rolle holen')}${button('unrole', 'Rolle abgeben', '', 'ghost')}</div>
            </div>
        </div>
    </div>
    <div class="sg-savebar"><span class="sg-muted" id="sg-dirty" aria-live="polite"></span>${big('saveProfile', icon('check2') + ' Profil speichern', 'primary')}</div>
    <details class="card sg-box"><summary>Fehler oder Wunsch melden</summary><div class="sg-stack">
        ${input('kind', 'Typ')}${input('feedback', 'Beschreibung', 'maxlength="1800"')}<div>${button('feedback', 'Absenden')}</div>
    </div></details>`;

    const manage = admin ? `<div class="sg-pair">
        <div class="sg-stack">
            <div class="card sg-box">${title('inbox', 'Meldungen')}<div id="sg-reports" class="sg-stack"></div></div>
            <div class="card sg-box">${title('bar-chart', 'Statistik')}
                <div class="sg-actions"><label>Zeitraum<select class="form-select" id="sg-days">
                    ${[7, 30, 90].map((d) => option(d, d + ' Tage')).join('')}</select></label>${button('statistics', 'Statistik laden')}</div>
                <div id="sg-statistics" class="sg-stack"></div>
            </div>
        </div>
        <div class="sg-stack">
            <div class="card sg-box">${title('shield-check', 'Mitglied sperren oder Daten verwalten')}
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
            <div class="card sg-box">${title('slash-circle', 'Gesperrte Mitglieder')}<div id="sg-bans" class="sg-stack"></div></div>
            <div class="card sg-box">${title('collection', 'Spielekatalog')}
                <label>Spiel bearbeiten<select class="form-select" id="sg-catalog-game"></select></label>
                <div>${button('editCatalog', 'Im Rundenformular bearbeiten')}</div>
            </div>
        </div>
    </div>` : '';

    return `<section id="sg-page">
        <header class="sg-heading"><h2>${icon('controller')} Spielersuche</h2>
            <button type="button" class="btn btn-primary" id="sg-new" data-click="p:spielesuche:view" data-view="create" aria-controls="sg-create">${icon('plus-lg')} Neue Runde</button>
        </header>
        <div class="sg-toolbar">
            <nav id="sg-nav" aria-label="Spielersuche" class="sg-tabs">
                ${nav('board', 'Runden')}${nav('profile', 'Spielprofil')}${nav('ranking', 'Ranglisten')}
                ${admin ? nav('admin', 'Verwaltung') : ''}
            </nav>
        </div>
        ${panel('board', board)}${panel('create', create)}${panel('profile', profile)}
        ${panel('ranking', '<div class="sg-leaders" id="sg-leaders"></div>')}${admin ? panel('admin', manage) : ''}
        <dialog id="sg-manage" class="sg-dialog" aria-labelledby="sg-manage-title"><div id="sg-manage-body" class="sg-stack"></div></dialog>
    </section>`;
}
