export const icon = (name) => `<i class="bi bi-${name}" aria-hidden="true"></i>`;

export function layout({ button, input, check, option, admin }) {
    const nav = (key, label, symbol) => `<button type="button" class="nav-link" data-click="p:spielesuche:view"
        data-view="${key}" aria-controls="sg-${key}">${icon(symbol)}${label}</button>`;
    const panel = (key, body) => `<section class="sg-panel" id="sg-${key}" tabindex="-1" hidden>${body}</section>`;
    const title = (symbol, text) => `<h3>${icon(symbol)}${text}</h3>`;
    const choices = [
        ['all', 'Alle'],
        ['active', 'Aktiv'],
        ['planned', 'Geplant'],
        ['free', 'Freie Plätze'],
        ['mine', 'Meine Runden']
    ]
        .map(
            ([key, label]) => `<button type="button" class="btn btn-sm btn-ghost" data-click="p:spielesuche:scope"
        data-scope="${key}" aria-pressed="${key === 'all'}">${label}</button>`
        )
        .join('');

    const board = `<div class="sg-layout">
        <div class="sg-stack">
            <div class="sg-heading">
                <h3>Spielrunden <span id="sg-count" aria-live="polite"></span></h3>
                <button class="btn btn-icon btn-ghost" type="button" title="Aktualisieren" aria-label="Runden aktualisieren"
                    data-click="p:spielesuche:play" data-action="refresh">${icon('arrow-clockwise')}</button>
            </div>
            <label class="sg-search">${icon('search')}<input class="form-control" type="search" id="sg-filter"
                aria-label="Runden filtern" placeholder="Spiel oder Plattform suchen" data-input="p:spielesuche:filter"></label>
            <div class="sg-scopes" role="group" aria-label="Runden filtern">${choices}</div>
            <div id="sg-games" class="sg-stack"><div class="skeleton" aria-label="Lädt"></div></div>
            <div id="sg-history"></div>
        </div>
        <aside class="card sg-box sg-shortcuts">
            ${title('lightning-charge-fill', 'Schnellstart')}
            <p>Wähle ein Spiel für deine neue Runde.</p>
            <div id="sg-quick"></div>
            ${button('more', 'Alle Spiele anzeigen', '', 'ghost')}
        </aside>
    </div>`;

    const create = `<div class="sg-layout">
        <div class="card sg-box">
            ${title('controller', 'Neue Runde')}
            <label>Spielvorlage<select class="form-select" id="sg-preset" data-change="p:spielesuche:preset"></select></label>
            <div class="sg-pair">${input('game', 'Spiel', 'maxlength="60" placeholder="Name des Spiels" required')}
                ${input('platform', 'Plattform', 'maxlength="50" placeholder="z. B. PC"')}</div>
            <div class="sg-pair" id="sg-choices"></div>
            <div class="sg-pair sg-duration">
                ${input('size', 'Plätze inklusive dir', 'type="number" value="4" min="2" max="50"')}
                <label>Laufzeit<select id="sg-duration" class="form-select">${['10m', '20m', '30m', '1h', '3h', '24h']
                    .map((d) =>
                        option(d, d === '1h' ? '1 Stunde' : d.replace('m', ' Minuten').replace('h', ' Stunden'))
                    )
                    .join('')}</select></label>
            </div>
            <div class="sg-actions"><label><input id="sg-plan" type="checkbox" data-change="p:spielesuche:plan"> Später starten</label>${check('invite', 'Stammgruppe einladen')}<span id="sg-voice-option">${check('voice', 'Sprachraum')}</span></div>
            <div id="sg-schedule" hidden>${input('start', 'Startzeit', 'type="datetime-local"')}</div>
            <details id="sg-extra"><summary>Hinweise und Shoplink <span class="sg-muted" id="sg-extra-status"></span></summary><div class="sg-stack">
                ${input('note', 'Hinweise', 'maxlength="200"')}${input('shop', 'Shoplink', 'type="url" maxlength="400" placeholder="https://"')}
            </div></details>
            <div class="sg-actions sg-footer">${button('create', 'Runde starten', '', 'primary')}${button('back', 'Zurück zu den Runden', '', 'ghost')}</div>
        </div>
        <aside class="sg-stack">
            <div class="card sg-box">
                ${title('bookmark', 'Meine Vorlagen')}
                <div id="sg-templates" class="sg-stack"></div><p id="sg-no-templates">Speichere hier bis zu drei Runden für später.</p>
                ${button('template', icon('arrow-counterclockwise') + ' Letzte Runde übernehmen')}
                <details id="sg-library"><summary>Als Vorlage speichern</summary><div class="sg-stack">
                    ${input('title', 'Name deiner Vorlage', 'maxlength="32"')}${button('save', 'Vorlage speichern')}
                </div></details>
            </div>
            ${
                admin
                    ? `<details class="card sg-box"><summary>Spielekatalog bearbeiten</summary><div class="sg-stack">
                <p>Verwendet die Angaben der aktuellen Runde für alle Mitglieder.</p>
                ${input('catalog', 'Optionen', 'placeholder="Modus: Solo, Duo"')}
                ${button('presetSave', 'Spiel speichern')}${button('presetDelete', 'Aus Katalog löschen', '', 'outline-danger')}
            </div></details>`
                    : ''
            }
        </aside>
    </div>`;

    const profile = `<div class="sg-pair">
        <div class="card sg-box">
            ${title('person-circle', 'Mein Spielprofil')}
            <p id="sg-summary"></p>
            ${input('tags', 'Gamertags', 'maxlength="220"')}
            ${check('showTags', 'Gamertags zeigen')}${check('showStats', 'Statistik zeigen')}
            <div>${button('profile', 'Profil speichern', '', 'primary')}</div>
            <div class="sg-actions sg-footer">${input('color', 'Discord-Farbe', 'type="color"')}${button('color', 'Farbe speichern')}</div>
        </div>
        <div class="sg-stack">
            <div class="card sg-box">
                ${title('bell', 'Spielalarm')}
                <p>Du bekommst eine Discord-DM, wenn jemand eines dieser Spiele startet.</p>
                ${input('watch', 'Bis zu 20 Spiele, mit Komma trennen', 'placeholder="Minecraft, Valorant"')}
                <div>${button('watch', 'Alarm speichern')}</div>
                <div class="sg-actions" id="sg-options"></div>
            </div>
            <div class="card sg-box">${title('people', 'Stammgruppe')}
                ${input('squad', 'Bis zu zehn Discord-IDs, mit Komma trennen')}
                <div>${button('squad', 'Stammgruppe speichern')}</div>
            </div>
        </div>
    </div>
    <details class="card sg-box"><summary>Fehler oder Wunsch melden</summary><div class="sg-stack">
        ${input('kind', 'Typ')}${input('feedback', 'Beschreibung', 'maxlength="1800"')}<div>${button('feedback', 'Absenden')}</div>
    </div></details>`;

    const manage = admin
        ? `<div class="sg-pair">
        <div class="sg-stack">
            <div class="card sg-box">${title('inbox', 'Meldungen')}<div id="sg-reports"></div></div>
            <div class="card sg-box">${title('bar-chart', 'Statistik')}
                <div class="sg-actions"><label>Zeitraum<select class="form-select" id="sg-days">
                    ${[7, 30, 90].map((d) => option(d, d + ' Tage')).join('')}</select></label>${button('statistics', 'Statistik laden')}</div>
                <div id="sg-statistics"></div>
            </div>
        </div>
        <div class="card sg-box">${title('shield-check', 'Mitglieder verwalten')}
            ${input('target', 'Discord-ID')}${input('reason', 'Grund der Sperre', 'maxlength="200"')}
            <div>${button('manualBan', 'Mitglied sperren', '', 'outline-danger')}</div>
            <div id="sg-bans" class="sg-stack"></div>
            <details><summary>Daten exportieren oder löschen</summary><div class="sg-stack">
                <p>Für die oben angegebene Discord-ID. Das Admin-Reset-Passwort ist erforderlich.</p>
                ${button('export', 'Daten exportieren')}${button('erase', 'Spieldaten löschen', '', 'outline-danger')}
            </div></details>
        </div>
    </div>`
        : '';

    return `<section id="sg-page">
        <div class="sg-toolbar">
            <nav id="sg-nav" aria-label="Spielesuche" class="nav nav-pills">
                ${nav('board', 'Runden', 'controller')}${nav('profile', 'Spielprofil', 'person')}${nav('ranking', 'Ranglisten', 'trophy')}
                ${admin ? nav('admin', 'Verwaltung', 'shield-check') : ''}
            </nav>
            <button type="button" class="btn btn-primary" id="sg-new" data-click="p:spielesuche:view" data-view="create" aria-controls="sg-create">${icon('plus-lg')} Neue Runde</button>
        </div>
        ${panel('board', board)}${panel('create', create)}${panel('profile', profile)}
        ${panel('ranking', '<div class="sg-leaders" id="sg-leaders"></div>')}${admin ? panel('admin', manage) : ''}
    </section>`;
}
