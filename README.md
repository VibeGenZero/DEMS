![DEMS – Event-Management für Discord. Planen, anmelden und zusammen spielen.](docs/images/readme-banner.png)

# DEMS – Dein Event-Management-System

[![Docker Hub](https://img.shields.io/badge/Docker%20Hub-moritakahashi%2Fdems-2496ED?logo=docker&logoColor=white)](https://hub.docker.com/r/moritakahashi/dems)
[![Docker-Image-Version](https://img.shields.io/docker/v/moritakahashi/dems?sort=semver&logo=docker&logoColor=white&label=Image)](https://hub.docker.com/r/moritakahashi/dems/tags)
[![Docker Pulls](https://img.shields.io/docker/pulls/moritakahashi/dems?logo=docker&logoColor=white)](https://hub.docker.com/r/moritakahashi/dems)

DEMS plant die Events deiner Discord-Community: Mitglieder melden sich mit Discord an und tragen sich auf der Website oder direkt in Discord ein, der Bot kündigt Events an, erinnert und räumt hinterher auf. Du hostest DEMS selbst – kostenlos und Open Source (MIT).

**[DEMS entdecken](https://dems.mori-takahashi.de/)** · [Screenshots](https://dems.mori-takahashi.de/#einblicke) · [Plugin-Studio](https://dems.mori-takahashi.de/#studio)

**[DEMS 4.0 Beta 2.2 ausprobieren](#beta-testen)** · Wartungsupdate für die lokale Entwicklung.

![Event-Übersicht von DEMS](docs/images/events.png)

> DEMS ist ein unabhängiges Projekt und steht in keiner Verbindung zu Discord Inc. „Discord“ ist eine Marke von Discord Inc.

## 🚀 Funktionen

**Für Mitglieder**

*   Login mit dem Discord-Konto, kein eigenes Passwort.
*   Anmelden auf der Website oder direkt in Discord – per Button in der Ankündigung oder mit `/anmelden`. Events mit Formular öffnen in Discord ein Popup mit denselben Feldern.
*   Rollen-Slots wie Tank, Heiler oder Schaden, mit Ausweichrollen, falls die Wunschrolle voll ist.
*   Warteliste mit Nachrücken: Wird ein Platz frei, bekommt ihn der Nächste per DM angeboten und bestätigt mit einem Klick.
*   „Vielleicht“ sagen, ohne einen Platz zu belegen (Ersatzbank), und Gäste mitbringen.
*   Check-in per Code auf der Event-Seite oder per Button in Discord.
*   Profil mit kommenden Events, Verlauf, Statistik und Badges; Erinnerungs-DMs, die jeder selbst ein- und ausschalten kann.
*   Kalender-Abo: die eigenen Events in Google, Apple oder Outlook Kalender, mit Verschiebungen und Absagen.
*   Terminabstimmungen, Kommentare zu jedem Event (auf Wunsch gespiegelt in einen Discord-Thread) und ein Neuigkeiten-Dialog nach jedem Update.
*   Event-Assistent: Fragen zu Beginn, Regeln oder freien Plätzen im Chat auf der Event-Seite oder mit `/frage` in Discord. Die Antwort kommt nur aus den Daten des Events (wenn die KI eingerichtet ist).

**Für Admins**

*   Event-Editor als eigene Seite mit Vorschau für Übersicht und Discord: Banner, Plätze, Rollen-Slots, Rollen-Voraussetzungen, Anmeldeschluss und eigenes Formular; Serien, Vorlagen und Entwürfe.
*   Events mit KI erstellen (optional): Beschreib das Event in eigenen Worten, die KI füllt das Formular aus, gespeichert wird erst, wenn du speicherst. Anbieter nach Wahl: Ollama, OpenAI, Gemini, Anthropic oder OpenRouter.
*   Terminabstimmungen anlegen und aus dem Ergebnis mit einem Klick ein Event machen; alle, die abgestimmt haben, bekommen Bescheid.
*   Anmeldungen annehmen, ablehnen oder auf die Warteliste setzen – einzeln, gesammelt oder in einem Freigabe-Kanal in Discord.
*   Mitgliederübersicht, Auswertungen, CSV-Export und Audit-Log.
*   Bot-Zentrale für alle Nachrichten und Schalter, Wartungs- und Panic-Modus.
*   Einrichtung und Systemeinstellungen im Browser, ohne Konfigurationsdateien.

**In Discord**

*   Ankündigungen mit Buttons „Anmelden“ und „Zum Event“, live mitgezählter Aufstellung und eigenem Diskussions-Thread pro Event.
*   Slash-Commands: `/anmelden`, `/abmelden`, `/meine-events`, `/events`, `/event info`, `/abstimmungen`, mit eingerichteter KI `/frage`; für Admins `/event erstellen` und `/abstimmung erstellen`.
*   Erinnerungen per DM, private Event-Kanäle und Event-Rollen, Discord-Server-Events, die mit DEMS synchron bleiben.
*   Nach dem Event sperrt und archiviert der Bot den Thread und entfernt Kanäle und Rollen wieder.

**Plugins**

*   Vier offizielle Plugins, die du unter **Admin › System › Plugins** einschaltest: „Event einreichen“ (Mitglieder schlagen Events vor, das Team übernimmt oder lehnt ab), „Design anpassen“ (Farben, Ecken, Schrift, eigenes CSS), „Badges“ (von Hand oder automatisch vergeben, optional mit Discord-Rolle) und „Event-Feedback“ (1 bis 5 Sterne nach dem Event).
*   Eigene Plugins schreibst du mit dem Plugin-SDK und dem Plugin-Studio (siehe [Entwicklung](#-entwicklung)).
*   Plugin-Pakete (`.dems`) von anderen lädst du erst hoch, wenn `PLUGINS_UPLOAD=true` in der `.env` steht. Fremder Code läuft mit vollem Zugriff auf DEMS – installiere nur, was du kennst.

## 🧭 So arbeitet DEMS

Die Mindmap zeigt den ganzen Ablauf, von der Einrichtung bis zum Aufräumen nach dem Event. Die Nummern folgen dem Weg eines Events; was unter „Im Hintergrund“ steht, läuft die ganze Zeit mit.

<!-- GitHub lays out this mindmap with its own Mermaid build (cose-bilkent). Some node sets let a child land on its
     parent, the edge gets no path and the diagram fails with "Cannot read properties of null (reading 'replace')",
     although it renders locally. After editing the mindmap, check the rendered README on GitHub. -->

```mermaid
mindmap
  root((DEMS))
    1 Einrichten
      Docker und HTTPS-Proxy
      Setup-PIN
      Einrichtungsassistent
      Login mit Discord
      Admin per Discord-Rolle
    2 Planen
      Terminabstimmung
      Event-Editor
      KI-Entwurf
      Vorlagen und Serien
      Ankündigung mit Buttons
      Diskussions-Thread
    3 Anmelden
      Website oder /anmelden
      Formular und Slots
      Freigabe durch Admins
      Warteliste und Nachrücken
      Vielleicht und Gäste
      DM bei jeder Änderung
    4 Event
      Erinnerungs-DMs
      Kalender-Abo
      Event-Assistent
      Check-in
      Kommentare
    5 Danach
      Archiv nach 24 h
      Kanäle und Rollen weg
      Feedback
      Badges
      Auswertungen
    Im Hintergrund
      Node.js-Prozess
      PostgreSQL oder SQLite
      Zeitplaner
      Wartungsmodus
      Audit-Log
      Plugins
```

## 🐳 Selbst hosten

### Was du brauchst

*   Einen Server mit [Docker](https://docs.docker.com/get-docker/) (inkl. Compose), z. B. einen kleinen VPS. Das Image [`moritakahashi/dems`](https://hub.docker.com/r/moritakahashi/dems) liegt öffentlich auf Docker Hub und läuft auf `amd64` und `arm64`. Dasselbe Image mit denselben Tags gibt es bei GitHub Packages als [`ghcr.io/vibegenzero/dems`](https://github.com/VibeGenZero/DEMS/pkgs/container/dems).
*   Eine Domain mit **HTTPS** davor, z. B. über Caddy, Traefik oder den Proxy deines Hosters. Ohne HTTPS funktionieren Login und Einrichtung nicht.
*   Eine Discord-Anwendung im [Developer Portal](https://discord.com/developers/applications) und Rechte zum Verwalten deines Discord-Servers. Wie du sie anlegst, zeigt dir der Einrichtungsassistent Schritt für Schritt.

### Installieren

```bash
mkdir dems && cd dems
curl -O https://raw.githubusercontent.com/VibeGenZero/DEMS/main/compose.yaml
docker compose up -d
docker compose logs dems | grep Setup-PIN   # nach ein paar Sekunden
```

1.  Compose startet drei Dienste: die Datenbank (PostgreSQL, Passwort wird beim ersten Start zufällig erzeugt), einen kleinen Helfer dafür und DEMS selbst auf Port 3000.
2.  Leite deine Domain per HTTPS-Proxy auf Port 3000 weiter. Ein vollständiges Beispiel mit Traefik steht in [`docs/wiki/ops/deployment.md`](docs/wiki/ops/deployment.md). Der Port ist nur auf dem Server selbst offen (`127.0.0.1`); läuft dein Proxy auf einem anderen Rechner, setze `DEMS_BIND=0.0.0.0` in der `.env`.
3.  Öffne `https://<deine-domain>`, gib die Setup-PIN aus dem Log ein und folge dem Assistenten: Discord-Anwendung, Bot einladen, Server-ID, Adresse, Admin-Rolle und optional die KI. Die Werte speichert DEMS in der Datenbank.

Danach meldest du dich mit Discord an. Wer auf deinem Discord-Server „Administrator“ ist oder die gewählte Admin-Rolle hat, ist in DEMS Admin.

### Beta testen

[DEMS 4.0 Beta 2.2](https://github.com/VibeGenZero/DEMS/releases/tag/4.0.0-beta.2.2) (kurz **4.0-b2.2**) hat auf [Docker Hub](https://hub.docker.com/r/moritakahashi/dems/tags?name=4.0.0-beta.2.2) den festen Tag `4.0.0-beta.2.2`. Mit `beta` holst du beim nächsten Pull die jeweils neueste Vorabversion. `latest` bleibt stabil.

**Nimm eine getrennte Testinstanz** mit eigener Discord-Anwendung und eigenem Testserver. So bleiben Bot, Nachrichten und Daten deiner Community getrennt. Starte mit Docker Compose in einem neuen Ordner. Der eigene Projektname trennt die Volumes von der normalen Installation.

```bash
mkdir dems-beta && cd dems-beta &&
curl -fsSLo compose.yaml https://raw.githubusercontent.com/VibeGenZero/DEMS/4.0.0-beta.2.2/compose.yaml &&
printf '%s\n' 'COMPOSE_PROJECT_NAME=dems-beta' 'DEMS_TAG=4.0.0-beta.2.2' 'DEMS_PORT=3100' > .env &&
docker compose pull &&
docker compose up -d --wait &&
docker compose ps &&
docker compose logs dems | grep Setup-PIN
```

Warte, bis `dems` als `healthy` erscheint. Leite eine eigene HTTPS-Testdomain auf `127.0.0.1:3100` weiter und folge mit der PIN dem [Einrichtungsassistenten](#installieren). Prüfe unter **Start** deine Woche und unter **Mehr → Website** die Vorschau der MiniPage. Melde Probleme mit Version und Schritten zur Reproduktion [auf GitHub](https://github.com/VibeGenZero/DEMS/issues/new). Lass PIN, Tokens und Mitgliedsdaten weg.

**Von einer früheren Beta aktualisieren** – Sichere zuerst die Testinstanz. Setze im bestehenden Testordner in der `.env` nur `DEMS_TAG=4.0.0-beta.2.2`. Behalte den Projektnamen und die Volumes bei. Führe `docker compose pull dems && docker compose up -d --wait dems` aus. Unter **Neuigkeiten** sollte anschließend Beta 2.2 stehen.

**Discord prüfen** – Kontrolliere unter **System → Übersicht → Discord-Rechte** die Berechtigungen. Der [Prüfbericht zu allen 15 Plugins](docs/releases/4.0.0-beta.2-tests.de.md) erklärt, wie du mit einem Testbot eine einzelne Nachricht senden und von Discord zurücklesen kannst.

* **Weitere Betas testen** – Ändere im Testordner die Zeile in der `.env` auf `DEMS_TAG=beta`. Führe für jedes Update `docker compose pull dems && docker compose up -d dems` aus.
* **Test beenden** – Führe im Testordner `docker compose down` aus. Die Testdaten bleiben erhalten. Die stabile Instanz läuft unabhängig weiter.
* **Mit Bestandsdaten testen** – Verwende eine isolierte Kopie und beachte die [Anleitung zu Sicherung und Wiederherstellung](docs/releases/4.0.0-betrieb.de.md). Für den Rückweg brauchst du den Datenstand vor dem Upgrade. Ein Wechsel auf `latest` macht Datenbankänderungen nicht rückgängig.

### Schnellstart mit einem einzigen Container

Zum Ausprobieren oder für eine kleine Community läuft das Image auch allein, ohne `compose.yaml` und ohne PostgreSQL:

```bash
docker run -d --name dems -p 3000:3000 -v dems-data:/app/data --restart unless-stopped moritakahashi/dems
docker logs dems | grep Setup-PIN   # nach ein paar Sekunden
```

DEMS legt dann eine eingebaute Datenbank (SQLite) im Volume `dems-data` an. Auf dem eigenen Rechner öffnest du `http://localhost:3000`, auf einem Server brauchst du wie oben HTTPS davor.

*   **Das Volume ist Pflicht:** Ohne `-v dems-data:/app/data` gehen die Daten verloren, sobald der Container gelöscht wird.
*   Für den Dauerbetrieb und größere Communities empfehlen wir den Weg mit `compose.yaml` und PostgreSQL. Einen automatischen Umzug von der eingebauten Datenbank zu PostgreSQL gibt es nicht.
*   Aktualisieren: `docker pull moritakahashi/dems`, dann `docker rm -f dems` und den `docker run`-Befehl erneut ausführen. Sichern: Container stoppen und das Volume `dems-data` sichern, darin liegen Datenbank, Banner und eigene Plugins.

### Aktualisieren

Die [Übersicht zu DEMS 4.0](docs/wiki/overview/dems-4.md) führt zu den neuen Funktionen und den [Neuigkeiten](updates.json). Für den Wechsel von 3.10 auf 4.0 gibt es eine [Anleitung zu Sicherung, MiniPage, Plugins und Rückweg](docs/releases/4.0.0-betrieb.de.md). Der [Prüfbericht](docs/releases/4.0.0-abnahme.de.md) dokumentiert den Stand der Freigabevorbereitung.

```bash
docker compose pull && docker compose up -d
```

*   Admins sehen unter **Admin › System**, wenn es eine neuere Version gibt. Dafür fragt DEMS zweimal am Tag die öffentlichen GitHub-Releases ab, ohne Daten über deine Installation. Abschalten mit `UPDATE_CHECK=false` in der `.env`.
*   Was sich geändert hat, steht in den [Releases](https://github.com/VibeGenZero/DEMS/releases) und nach dem Update im Neuigkeiten-Dialog der App.
*   Für Vorabversionen gibt es die [Beta-Anleitung](#beta-testen).

### Sichern

```bash
docker compose exec -T postgres pg_dump -U dems dems > dems-backup.sql                                       # Datenbank
docker run --rm -v dems_dems-data:/data -v $PWD:/backup alpine tar czf /backup/dems-uploads.tgz -C /data .  # Banner und eigene Plugins
```

Die Daten liegen in den Volumes `dems-pg` (Datenbank), `dems-data` (Banner, eigene Plugins) und `dems-secrets` (Datenbank-Passwort). Sie überleben Neustarts und Updates; `docker compose down -v` löscht sie.

### Konfiguration

Alles Nötige stellst du im Einrichtungsassistenten und später unter **Admin › System** ein. Wer lieber mit Dateien arbeitet, legt neben `compose.yaml` eine `.env` an: Ein dort gesetzter Wert hat Vorrang und ist in der Oberfläche gesperrt. Alle Variablen mit Erklärung stehen in [`.env.example`](.env.example), zum Beispiel:

| Variable | Wofür |
| --- | --- |
| `DEMS_PORT` | anderer Host-Port als 3000 |
| `DEMS_BIND` | `0.0.0.0`, wenn dein Proxy DEMS über die IP des Servers erreicht (Standard: nur `127.0.0.1`) |
| `TRUST_PROXY` | Adresse deines Proxys, wenn er nicht auf demselben Server, im Docker-Netz oder in einem privaten Netz läuft |
| `TIMEZONE` | Zeitzone für Event-Zeiten in Bot-Nachrichten (Standard: `Europe/Berlin`) |
| `DISCORD_THREAD_SYNC` | Kommentare mit den Discord-Threads der Events spiegeln |
| `AI_PROVIDER` | KI einschalten (`ollama`, `openai`, `gemini`, `anthropic`, `openrouter`); geht auch unter **Admin › System › KI** |
| `PLUGINS_UPLOAD` | Hochladen von Plugin-Paketen anderer erlauben |

### Aus dem Quellcode bauen

Statt das fertige Image zu ziehen, kannst du es im geklonten Repo selbst bauen:

```bash
git clone https://github.com/VibeGenZero/DEMS.git && cd DEMS
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

Bisher aus dem Quellcode gebaut? `compose.yaml` zieht jetzt das veröffentlichte Image, `--build` allein baut nichts mehr. Wer weiter selbst baut, nimmt `git pull && docker compose -f compose.yaml -f compose.build.yaml up -d --build`.

### Probleme

| Problem | Lösung |
| --- | --- |
| Die Seite bleibt beim Laden hängen | DEMS über `https://<domain>` öffnen, nicht über `http://<ip>:3000`. |
| Nach dem Discord-Login wieder auf der Login-Seite | Der Proxy muss HTTPS sprechen und `X-Forwarded-Proto` setzen. Läuft er nicht auf demselben Server, im Docker-Netz oder in einem privaten Netz (z. B. über Tailscale `100.x` oder eine öffentliche IP), setze `TRUST_PROXY=<Adresse des Proxys>` in der `.env`. |
| Ständig „Zu viele Anfragen“ | DEMS sieht bei allen Nutzern die Adresse des Proxys, alle teilen sich ein Limit: `TRUST_PROXY` auf die Adresse des Proxys setzen. |
| „502 Bad Gateway“ | Der Port ist nur auf `127.0.0.1` offen. Verbindet sich der Proxy über die IP des Servers (anderer Rechner, Nginx Proxy Manager oder cloudflared im eigenen Container): `DEMS_BIND=0.0.0.0` in der `.env` und den Port per Firewall nur für den Proxy öffnen. |
| Discord lehnt den Bot ab („Used disallowed intents“) | Im Developer Portal unter „Bot“ den „Server Members Intent“ einschalten. |
| Werte aus der `.env` kommen nicht an | Die `.env` muss neben `compose.yaml` liegen; danach `docker compose up -d --force-recreate`. |
| Keine Chat-Blase, kein `/frage`, kein „Mit KI erstellen“ | Die KI ist optional und ab Werk aus: unter **Admin › System › KI** einen Anbieter einrichten. |

Mehr Hilfe im [Deployment-Wiki](docs/wiki/ops/deployment.md#troubleshooting).

## 🔒 Sicherheit

Sicherheitslücken bitte nicht als öffentliches Issue melden, sondern privat über GitHub – wie das geht, steht in der [Security Policy](SECURITY.md).

## 🧪 Entwicklung

DEMS ist ein Node.js-Prozess (Express-API, statisches Frontend ohne Build-Schritt, discord.js-Bot, Plugin-Host) mit PostgreSQL in Produktion und SQLite für einen einzelnen Container, die Entwicklung und Tests. Zum Ausprobieren ohne Discord und ohne Datenbank:

```bash
git clone https://github.com/VibeGenZero/DEMS.git && cd DEMS
npm install
npm run dev:mock     # http://localhost:3000 mit Test-Personas und Beispiel-Events
npm test             # alle Tests
npm run test:e2e     # Browser-Tests mit Playwright (einmalig: npx playwright install chromium)
```

Node.js 22 oder neuer. Der Mock-Modus simuliert Discord, `npm run dev:reset` setzt die Beispieldaten zurück, `docker compose -f compose.dev.yaml up --build` startet ihn im Container. Aufbau, Regeln und Anleitungen stehen im Wiki unter [`docs/wiki/index.md`](docs/wiki/index.md), die Projektregeln in [`CLAUDE.md`](CLAUDE.md).

**Plugins entwickeln:** `npm run plugin` legt ein neues Plugin an, prüft es und baut daraus ein `.dems`-Paket; `npm run plugin:studio` öffnet eine Entwicklungsumgebung im Browser mit Editor, Live-Vorschau, Debug-Ansicht und KI-Assistent. Die Anleitung steht in [`docs/wiki/howto/write-plugin.md`](docs/wiki/howto/write-plugin.md), das SDK in [`docs/wiki/concepts/plugin-sdk.md`](docs/wiki/concepts/plugin-sdk.md).

Für Codex gibt es den optionalen [Skill `dems-plugin`](docs/wiki/howto/write-plugin.md#codex-skill). Er hilft dir, eigene Plugins zu entwickeln, zu prüfen und als `.dems`-Paket zu bauen. Auf der [Website](https://dems.mori-takahashi.de/#skill) findest du den Installationsbefehl und den ZIP-Download.

Beiträge sind willkommen: Issues und Pull Requests gern auf Deutsch.

## 📝 Lizenz & Credits

Entwickelt von **Mori Takahashi** (Lyonel Berzen).
Dieses Projekt ist unter der [MIT Lizenz](LICENSE) veröffentlicht.
