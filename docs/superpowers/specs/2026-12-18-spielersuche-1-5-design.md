# Spielersuche 1.5 — consistent Discord design and simpler use

## Intent

The official plugin `plugins/spielesuche` (not yet on `main`, not released) should look like a part of DEMS and be simpler to use, from the Discord messages to the web page. Performance and code structure are not goals; they change only where these two goals need it.

Today the Discord messages use classic embeds while the rest of DEMS (event announcements, polls, approvals, `/my-events`) uses Components V2; replies such as profile, ranking and list are plain text; there are 26 slash commands and every member sees the admin ones; creating a round in Discord sets start and duration only through a slash command; the public post gives the host no controls; the rating DM shows at most four players; on the web page "Details" and "Runde verwalten" open the same area, the profile has four save buttons and the admin area shows raw Discord IDs; the visible name alternates between "Spielesuche" and "Spielersuche".

## Decisions by the owner

1. Goals: consistent look and simple use. All four pain points are in scope: creating in Discord, managing in Discord, web cards and profile, rating.
2. Slash commands are bundled into about five commands with subcommands; admin commands are visible to admins only.
3. The public post gets a **"Verwalten"** button: host and moderators get their menu, everybody else a hint.
4. The visible name is **"Spielersuche"** everywhere. The id `spielesuche` stays in routes, data and folders.

## Approaches

- **Staged on the 1.4 branch (chosen).** Each stage test-first, green `npm test`, one commit. The bot keeps building Discord payloads from plain plugin data (SDK security model); the plugin server computes the shared wording (subtitle, facts, vacancy) once so the web page and Discord show the same texts.
- One big change: a huge diff that is hard to verify.
- A shared web/Discord render module: CommonJS and browser ESM cannot share it without a build step, and it would blur the SDK boundary.

## Design

### Commands (`plugins/spielesuche/commands.js`)

| Command | Subcommands |
|---|---|
| `/spielersuche` | `starten` (spiel, start?, plattform, kommentar, shoplink, max, laufzeit, voice, squad; replaces `-planen`), `liste`, `wiederholen`, `vorlage` (group: speichern/starten/löschen/liste), `melden` (modal) |
| `/runde` | `verwalten` (leitung?), `verlängern` (dauer), `spotlight` |
| `/spielprofil` | `anzeigen` (user?), `gamertags` (modal), `farbe`, `alarm` (group hinzufügen/entfernen/liste), `squad` (group), `rangliste`, `rolle` |
| `/spielersuche-mod` | `sperren`, `entsperren`, `sperrliste` (visible to all, the server checks the moderator role) |
| `/spielersuche-admin` | `setup`, `moderation` (modrolle, logkanal, rufschwelle, warnung-aus), `ki` (group status/an/aus/anweisungen), `neu-laden`, `zurücksetzen`; `default_member_permissions` ManageGuild, the server still checks `hasAdminRole` |

`/account`, `/spielersuche-planen`, `/ki`, `/setlogkanal`, `/setmodrole`, `/setrufschwelle`, `/restart`, `/reset`, `/setup`, `/report`, `/farbe` and the rest disappear into the bundles. `bot/groupInteractions.js` reads subcommand groups (option type 2) as `options.group` + `options.sub`. Every text that names an old command changes.

### Discord messages — Components V2 only (no `content`, no `embeds`)

Builders live in a new `bot/groupViews.js` (`post`, `endedPost`, `panel`, `preview`, `manage`, `controls`, `reminder`, `chatClosed`, `reply`); the rating DM builder lives in `plugin-sdk/discord.js`. Limits: 40 components, 4000 characters of text. No emojis.

- **Public post**: container in the accent colour (Spotlight gold, planned blurple, otherwise the host colour), host avatar as thumbnail only for an https Discord CDN URL; header line, `### Game`, subtitle, separator, vacancy and time, host and participants, facts, note and shop link; buttons [Ich bin dabei|Voranmelden|Runde voll] [Verlassen|Abmelden] [Verwalten] [Melden]. The role mention is a text display above the container, sent once (`allowedMentions` only on the first send), never on edits.
- **Ended post**: grey, "Game · beendet", "Vorzeitig beendet|Abgelaufen · n Spieler · start–end", no buttons; built from a `summary` (`game`, `subtitle`, `size`, `count`, `start`) that `bot/groups.js` stores in the record when it publishes. Records without `summary` show a generic closing line. An old embed post that Discord refuses to edit into V2 is deleted and sent again; the pin is set again.
- **Interface panel**: short how-to, active and planned counters, game menus A–M / N–Z as today, buttons [Eigenes Spiel] [Gamertags] [Rolle erhalten|Rolle abgeben], footer "Alle Funktionen kostenlos".
- **Create flow** (ephemeral, updated in place): pick a game or [Eigenes Spiel] → modal (Spiel, Plattform, Plätze, Hinweis). Preview: container that looks like the later post, then menus for mode options (≤ 3), seats (2–25), **start** (Sofort, in 15/30 Min., in 1/2 Std., 18/19/20/21 Uhr as the next occurrence in the server time zone, labelled "heute"/"morgen"), **duration** (10m … 24h); buttons [Veröffentlichen] [Details …] [Abbrechen]. [Details …] opens a modal (Plattform, Hinweis, Shoplink, free start time). Each choice updates the preview instead of sending a new message. After publishing the same message reads "Runde veröffentlicht" with [Zum Post] (jump link) and [Verwalten]. A future start makes a planned round with preregistration.
- **Manage menu** (ephemeral, in place), opened from the public post, the room controls, the reminder or `/runde verwalten`: end time, seats, Spotlight state; [+10 Min.] [+30 Min.] [+1 Std.] [Spotlight]; [Sprachraum schließen|öffnen] [Runde beenden]; a select "Teilnehmer entfernen …". Moderators see only removal and closing; everybody else gets "Nur die Spielleitung oder die Moderation kann diese Runde verwalten." Closing asks in place; the server checks authority again on confirmation.
- **Room chat**: controls, reminder ([Verlängern] → manage menu) and closing note in V2, same content as today.
- **Melden** on the post opens a short modal ("Was ist los?").
- **Ephemeral replies**: `/spielprofil anzeigen`, `rangliste`, `liste`, `vorlage liste`, `alarm/squad liste`, `sperrliste` as a V2 container with heading and list; `liste` keeps its join menu.
- **DMs** (`plugin-sdk/discord.js`, official plugins with `discord:groups` only): invite card with [Dabei]; reputation alert with [Sperren] [Ignorieren]; rating "Runde beendet: X · bewerte bis <t:…:R>" with two multi-selects "Positiv bewerten …" / "Negativ bewerten …" for up to 25 players. After a choice the DM is updated and rated players leave both menus. The DM action whitelist grows; the interaction passes all `values`.

### Web page

`client.js` splits into `assets/board.js` (cards, details, manage dialog, rating card), `assets/create.js` (form, quick start, templates), `assets/profile.js` (extended) and `assets/admin.js`; `client.js` only wires them. Markup in `assets/views.js`, styles in `client.css` with tokens and DEMS components only.

- **Card**: one main action per role — guest: Beitreten/Voranmelden or chip "Voll"; participant: chip "Dabei" + Verlassen; host: **Verwalten** (opens a `<dialog>`). Avatars of the first participants and the seat meter. "Details" only expands information: facts, note, shop link, participants with avatar and gamertags, host stats, "Melden"; admins also get moderation (remove, ban, close).
- **Manage dialog** (host, admin): extend +10/+30/+60, Spotlight or "wieder verfügbar ab …", voice on/off, participants with avatar and "Entfernen", danger zone "Runde beenden" with confirmation. It stays open across the 30 s refresh and re-renders.
- **Rating card**: above the rounds, one card per finished round (24 h) with avatars and [+1] [−1] per player; rated players show a chip "Positiv bewertet"/"Negativ bewertet" (`history[].players[].vote`).
- **Profile** with one save button: identity with avatar and figures; five gamertag fields as in the Discord modal (Steam, Epic Games, Battle.net, Riot Games, Xbox), stored as "Label: Wert · …" with unknown parts kept; visibility switches; colour swatches with the ten `/spielprofil farbe` colours plus a custom colour; game alarm and squad as chips with search; [Profil speichern] → new `/play` action `saveProfile` reusing the existing checks. Unsaved changes are marked and polling never overwrites them. "Rolle holen/abgeben" still acts at once.
- **Admin**: reports and bans show name and avatar instead of IDs; banning, export and erasure pick the member through the `/members` search; statistics as bar lists (width through `data-style-*` + `applyStyleData`).

### Name

Visible texts in `plugin.json` (`name`, `description`), tab, page heading, errors, audit texts, Discord texts and admin hints say "Spielersuche". The wiki calls the plugin "Spielersuche (`spielesuche`)".

## Non-goals

Performance work on `active()`; new features (game art, calendar); a catalog editor rework; data format changes beyond additions; raw Discord components for custom plugins.

## Anti-goals

The plugin sending Discord payloads (breaks the SDK boundary); double role pings on edits; profile input lost to polling; controls that bypass moderator rights.

## Calls made by the builder

1. `/spielersuche-planen` merges into `/spielersuche starten`; `/account` disappears.
2. `/spielersuche-admin` is hidden through ManageGuild; when the DEMS admin role lacks that permission, server owners allow it under Server Settings → Integrations. The server still checks.
3. `/spielersuche-mod` stays visible to all because the moderator role is not a Discord permission.
4. Rating in Discord through two multi-selects, on the web through +1/−1 per person.
5. Gamertags: five fixed platforms (a Discord modal has at most five inputs); unknown parts are kept.
6. Web management as a native `<dialog>`; "Details" only expands.
7. Plugin version 1.5.0.
8. Catalog editor and statistics backend stay; only their display changes.
9. No emojis in Discord messages.
