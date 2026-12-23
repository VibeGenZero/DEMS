---
id: plugin-sdk
title: Plugin SDK — architecture, lifecycle, security model
type: concept
tags: [plugins, plugin-sdk, extensions, ctx, ui, hooks, permissions, trust, privacy, safe-mode, sdk-1]
sources: [plugin-sdk, plugins/game-status, plugins/streaming, plugins/support-tickets, test/statusSources.test.js, test/supportTickets.test.js, test/supportDiscord.test.js, e2e/statusSourcesState.spec.js, e2e/supportTicketsState.spec.js, examples/surface-demo, utils/checkin.js, plugins/event-submissions, plugins/custom-design, plugins/badges, plugins/event-feedback, plugins/spielesuche, test/gameDiscord.test.js, test/gameFinder.test.js, routes/plugins.js, routes/pluginStatic.js, routes/pluginTheme.js, routes/adminPlugins.js, routes/pluginUploadStore.js, public/design-boot.js, public/js/core/plugins.js, public/js/core/pluginTheme.js, public/js/core/passwordDialog.js, public/js/admin/system-plugins.js, routes/user.js, server.js, test/pluginClientGuards.test.js, docs/superpowers/specs/2026-11-19-plugin-sdk-design.md, docs/superpowers/specs/2026-11-20-custom-design-plugin-design.md, plugins/challenges, plugins/event-gallery, plugins/applications, middleware/mediaUpload.js, test/communityExtensionsServer.test.js, plugins/tournaments, plugins/giveaways, plugins/birthdays, plugins/community-levels, test/gameSchedule.test.js, test/gameEvents.test.js, test/optionalGamesApi.test.js, e2e/officialGamesState.spec.js]
depends_on: [server, data-layer]
see_also: [write-plugin, security, frontend-app, bot, data-model, api-index, event-lifecycle]
---
# Plugin SDK — architecture, lifecycle, security model

> TL;DR: A plugin is one folder with a `plugin.json` (+ optional `server.js`, `client.js`, `client.css`, `assets/`). Official plugins come from `<app>/plugins` (shipped in the image, chip „Offiziell“), custom ones from `PLUGINS_DIR` (default `data/plugins`, on the volume). Plugins run **in the DEMS process without a sandbox**, but reach DEMS only through a permission-checking `ctx` (server) and `ui` (browser) with plain-data in/out, so isolation can be added later. `plugin-sdk/host.js` discovers, validates and loads them at startup (`register(ctx)` with 5 s timeout), admins switch them in System › Plugins (custom: trust dialog + reset password + audit log) and, only with `PLUGINS_UPLOAD=true`, upload, replace and remove custom `.dems` packages there (reset password), `PLUGINS_SAFE_MODE=true` runs no plugin code (plugins can then only be switched off). SDK 1.0 = routes, own data (reserved `userId` → purged on account deletion), settings, seven hooks, rate-limited DMs/channel posts, a tab page, the event editor prefilled with an origin. SDK 1.1 (`sdk: 1.1`) adds `ctx.registrations` + hook `registration.checkedIn` (`registrations:read`), guarded Discord roles (`discord:roles`), `ctx.members.search` and `ctx.profile.badges` (plugin badges on the member's profile). SDK 1.2 adds official group providers and the Spielersuche plugin. SDK 1.3 adds Discord category fields and validates required settings on activation and startup. Writing one: [write-plugin](../howto/write-plugin.md).

Spec: [2026-11-19-plugin-sdk-design](../../superpowers/specs/2026-11-19-plugin-sdk-design.md) (#155). Where this page and the spec differ, this page follows the code.

## Architecture

| Part | File | Does |
|---|---|---|
| entry | `plugin-sdk/index.js` | `initPlugins(options)` (once, in `server.js` after migrations, system config and AI settings, before `listen`; a failure never blocks the start), `pluginHost()` for routes |
| manifest | `plugin-sdk/manifest.js` | `validateManifest(raw, folder, { fileExists })`, `PERMISSIONS` (with German labels), `SETTING_TYPES`, `SDK_VERSION = 1`, `SDK_MINOR = 4`, `SDK_VERSIONS = [1, 1.1, 1.2, 1.3, 1.4]`, `SDK_1_1_PERMISSIONS` |
| discovery | `plugin-sdk/discovery.js` | `discoverPlugins({ officialDir, customDir })`: every sub-folder (or directory link) with `plugin.json`, dot folders (`.incoming-*`, `.old-*`) skipped; official first; a custom folder with an official id → „Ungültig: Die ID gehört einem offiziellen Plugin.“; a valid custom plugin gets `permissionCheck` (its code read, never run, by the permission scanner: `missing`, `unused`, `warnings`, `tooBig`) |
| host | `plugin-sdk/host.js` | lifecycle, on/off, admin views (`views.js`), settings validation, data delete, `purgeUser`, `wipeAllData`, `reportError`; one write chain per plugin (state writes are read-merge-write) |
| state | `plugin-sdk/state.js` | `pluginState/<id>` and `pluginSettings/<id>` (see [data-model](data-model.md)) |
| ctx | `plugin-sdk/context.js`, `data.js`, `discord.js`, `theme.js`, `themeCss.js` | the server API, built once per plugin (a fresh one only for a retry after a failed `register`); `theme.js` + `themeCss.js` store allow-list-filtered CSS in `pluginThemes` |
| hooks | `plugin-sdk/hooks.js`, `plugin-sdk/coreHooks.js` | per-plugin queues; the core's emit helpers (`safeEmit`, `emitEventCreated`, `emitRegistrationCheckedIn`, …) and the `pluginOrigin` check |
| members | `plugin-sdk/members.js` | `ctx.members.get/search` (`toPluginMember`: name = display, user or global name) |
| profile | `plugin-sdk/profile.js` | `validatePluginBadges`, `collectPluginBadges` for `GET /api/user/profile` (SDK 1.1) |
| registrations | `plugin-sdk/registrations.js` | `ctx.registrations.list({ eventId, userId })` and `toPluginRegistration` (SDK 1.1) |
| errors | `plugin-sdk/errors.js` | `PluginPermissionError`, `PluginDataError`, `PluginHttpError` (`ctx.httpError`), `PluginHostError` (German messages) |
| API | `routes/plugins.js` | `GET /api/plugins` (client list) + dispatcher `/api/plugins/<id>/…` (on/off checked per request; optional `password: true` admin reset password guard; a handler that has not answered after 30 s → 504 „Das Plugin hat nicht rechtzeitig geantwortet.“ + `lastError`, its late result is dropped) |
| theme CSS | `routes/pluginTheme.js`, `public/design-boot.js`, `public/js/core/pluginTheme.js` | `GET /theme.css` (public, ETag + `no-cache`) and `GET /theme-preview.css` (admin only, `no-store`) linked as `#custom-theme` in `<head>`, escape hatch `?design=standard` in `design-boot.js`, `ui.theme` + `#design-preview-bar` |
| files | `routes/pluginStatic.js` | `/plugins/<id>/client.js`, `client.css`, `assets/<name>` of switched-on plugins only |
| admin API | `routes/adminPlugins.js`, `routes/pluginUploadStore.js` | `GET /api/admin/plugins`, `PUT …/:id/enabled`, `PUT …/:id/settings`, `DELETE …/:id/data`; with `PLUGINS_UPLOAD=true` also `POST …/upload/check`, `POST …/upload/install`, `DELETE …/:id` (checked uploads wait in memory: 10 min, 3 per session, 20 in all, taken once) — see [routes-admin](../modules/routes-admin.md) |
| browser | `public/js/core/plugins.js`, `public/js/core/passwordDialog.js` | `loadPlugins()` (after the privacy consent), the `ui` object, pages at `#p/<id>`, navbar tabs, core reset password dialog `#passwordModal` — see [frontend-app](../modules/frontend-app.md) |
| admin UI | `public/js/admin/system-plugins.js`, `plugin-library.js`, `plugin-upload.js` | System › Plugins (cards, switch, trust dialog `#pluginTrustModal`, settings, „Daten löschen“) |
| reference plugins | `plugins/event-submissions/`, `plugins/custom-design/`, `plugins/badges/`, `plugins/event-feedback/`, `plugins/spielesuche/` | „Event einreichen“, „Design anpassen“, „Badges“, „Event-Feedback“ and „Spielersuche“ (official) |

```mermaid
flowchart LR
  Disk[["plugins/ + PLUGINS_DIR"]] --> Discovery --> Host
  State[("pluginState, pluginSettings")] --> Host
  Host -->|"register(ctx)"| Server["plugin server.js"]
  Server -->|"ctx.routes"| Dispatcher["/api/plugins/<id>/…"]
  Server -->|"ctx.hooks"| Hooks
  Core["routes/admin.js, routes/user.js, bot/"] -->|"after the write"| Hooks
  Server -->|"ctx.data"| Data[("plugin:<id>:<coll>")]
  Server -->|"ctx.discord"| Bot["sendAutomaticDM, bot.sendPluginChannelMessage"]
  SPA["core/plugins.js"] -->|"import /plugins/<id>/client.js"| Client["plugin client.js"]
  Client -->|"ui.api"| Dispatcher
```

## Lifecycle

| Situation | What happens |
|---|---|
| start | discover both folders, read `pluginState`; only plugins that are **on and confirmed** get their `server.js` required; `register(ctx)` must settle within 5 s — a throw/timeout → status „Fehler: …“, `lastError` stored, plugin off, DEMS continues |
| switch on (admin) | official: at once; custom: needs `trust: true` + reset password and stores `confirmedVersion`/`confirmedPermissions`. First use requires + registers; switching on again reuses the first registration (Node cannot unload a module); after a failed `register` it retries with a fresh `ctx` and clears the old error |
| switch off | routes answer 404 `Plugin nicht gefunden.`, hooks are skipped (gate checked right before each handler), client no longer listed or served, `ctx.onDisable` callbacks run (2 s each); data and settings stay |
| custom plugin changed on disk | `version` ≠ `confirmedVersion` or a permission not in `confirmedPermissions` → starts off with „Bestätigung nötig“ until switched on again. Official plugins skip this check |
| new folder / new code | discovery happens only at start, except that an upload re-reads that one plugin folder (`replacePlugin`; the re-read scans the plugin's code synchronously, ≤ 20 MB); a module is never required twice: restart DEMS after adding or changing a plugin by hand (copied folder, CLI `install`) |
| upload (`PLUGINS_UPLOAD=true`) | System › Plugins: `POST /api/admin/plugins/upload/check` checks the `.dems` without running or writing anything (report with errors, manifest, sizes and the permission check: code vs. manifest, `missing`/`unused`/`warnings`) → `POST …/upload/install` with the reset password re-checks the same bytes, unpacks atomically into `PLUGINS_DIR/<id>` and re-reads that one folder: a new plugin shows at once as custom and „Aus“ (switching on = the usual trust dialog + reset password). Refused in safe mode, for official ids and without the switch; audit `PLUGIN_UPLOAD` |
| replace by upload | only with `replace: true` and only while the plugin is off (409 „Schalte das Plugin zuerst aus.“, also while it registers or a switch is queued); the replaced plugin is stored off (`enabled: false`), so the new code needs a new switch-on. If its code was already loaded since start, it gets chip `restart` „Neustart nötig“ and cannot be switched on before DEMS restarts (then „Bestätigung nötig“ when version or permissions changed). Audit `PLUGIN_UPLOAD` „… ersetzt“ |
| update review | „Update prüfen“ binds the installed id. The server compares the installed manifest with the incoming one, including SDK, declared grant changes and required setting keys and types. New grants on replacement require explicit approval. The session-bound check pins the old manifest revision, rechecked before the swap, so an intervening update invalidates an older approval. Stored settings survive, and a failure to persist the disabled state prevents the swap. |
| remove (`DELETE /api/admin/plugins/:id`) | custom and off only, reset password, needs `PLUGINS_UPLOAD=true` (works in safe mode); deletes the folder only — the state stays, so the plugin shows as „Verwaist“ with „Daten löschen“; official plugins: 409 „Offizielle Plugins können nicht entfernt werden.“. Audit `PLUGIN_REMOVE` |
| image update brings a new official plugin | starts off (no state) |
| dev mock mode | The original sample plugins start enabled when no state exists. The ten optional plugins introduced in 4.067–076 start off even in mock mode. The plugin under development (`plugin dev`, host option `devPluginId` from `PLUGINS_DEV_ID`) starts on and confirmed. |
| `PLUGINS_SAFE_MODE=true` | no plugin code runs; every card shows „Abgesicherter Modus aktiv“, `/api/plugins` `[]`, routes and files 404; switching **on** is refused (409 „Abgesicherter Modus aktiv – Plugins lassen sich nicht einschalten.“), switching **off** works (stores `enabled: false`, audit `PLUGIN_DISABLE`, runs no plugin code) — only the switch of a plugin stored on is enabled (the view's `enabled`). Recovery from a plugin that breaks the start: restart with `PLUGINS_SAFE_MODE=true`, switch the broken plugin off in System › Plugins, remove the line, restart |
| folder gone | the state entry (or its collections) stays as card „Verwaist“: no switch, no settings, „Daten löschen“ also removes the state entry |

Status chips (`plugin-sdk/views.js`): `off` Aus, `on` An, `error` Fehler: …, `confirm` Bestätigung nötig, `invalid` Ungültig: <Grund>, `incompatible` Inkompatibel (SDK <n>), `orphaned` Verwaist, `safe` Abgesicherter Modus aktiv, `restart` Neustart nötig (an upload replaced the folder after its code had been loaded; switching on is refused until DEMS restarts, and its card shows a disabled switch and opens no trust dialog). A runtime error (route 500, hook throw) keeps the plugin on and shows `lastError` + time as a warning line; the message limit shows „Nachrichtengrenze erreicht (bis HH:MM)“, the role limit „Rollengrenze erreicht (bis HH:MM)“ (both joined with „ · “).

## Permissions (SDK 1.4)

`plugin.json` names `sdk: 1`, `sdk: 1.1`, `sdk: 1.2`, `sdk: 1.3` or `sdk: 1.4` (`SDK_VERSIONS` in `plugin-sdk/manifest.js`); 1.1 only adds to 1.0, so every 1.x plugin runs. The two 1.1 permissions need at least `sdk: 1.1`, else „Ungültig: Die Berechtigung „…“ braucht SDK 1.1.“ (`SDK_1_1_PERMISSIONS`). Known limit: DEMS 3.4.x shows a `sdk: 1.1` manifest as „Ungültig: SDK-Version fehlt.“

A missing permission throws `PluginPermissionError` („Dem Plugin fehlt die Berechtigung „…“.“). In-process this is a guard rail, not a wall.

| Permission | Allows | Shown as |
|---|---|---|
| `events:read` | `ctx.events.get/list`, the six `event.*` hooks | „Events lesen“ |
| `events:draft` | `ui.openEventEditor` with an origin; `pluginOrigin` accepted on create | „Events für das Team vorbereiten“ |
| `members:read` | `ctx.members.get`, `ctx.members.search` (SDK 1.1) | „Mitgliedernamen und Avatare lesen“ |
| `discord:dm` | `ctx.discord.sendDM` | „Direktnachrichten über den Bot senden“ |
| `discord:channel` | `ctx.discord.sendChannelMessage` | „Nachrichten in Discord-Kanäle posten“ |
| `theme` | `ctx.theme.saveDraft/discardDraft/publish/clear`, `ui.theme.showPreview/hidePreview/reload/isStandardMode` | „Aussehen der ganzen Seite ändern“ |
| `network` | nothing in `ctx`; declares internet access | „Verbindungen ins Internet aufbauen“ |
| `registrations:read` (SDK 1.1) | `ctx.registrations.list`, hooks `registration.checkedIn` and `registration.corrected` | „Anmeldungen lesen“ |
| `contacts:read` (SDK 1.4) | `ctx.members.contacts(userId)` returns confirmed contact IDs | „Bestätigte Kontakte lesen“ |
| `media:read` (SDK 1.4) | `ctx.media.list()` returns public artwork references | „Öffentliche Banner und Galeriebilder lesen“ |
| `games:draft` (SDK 1.4) | `ctx.events.fromGame(user.id, ref)` in the two official handoff plugins | „Eigene Spielrunden als Event vorbereiten“ |
| `events:teams` (SDK 1.4) | `ctx.events.teams(user, eventId?)` in the official tournament plugin | „Bestätigte Eventteams übernehmen“ |
| `clock:tick` (SDK 1.4) | `clock.tick` at process startup and every five minutes | „Regelmäßig im Hintergrund ausführen“ |
| `discord:groups` (SDK 1.2) | `ctx.discord.groups` for official plugins | „Gruppensuchen und private Discord-Kanäle verwalten“ |
| `discord:roles` (SDK 1.1) | `ctx.discord.listRoles/addRole/removeRole` | „Discord-Rollen vergeben und entziehen“ |
| `roles:read` (SDK 1.4) | `ctx.discord.roleOptions()`, including non-managed reviewer roles outside the bot's assignment scope | „Discord-Rollen für die Auswahl lesen“ |
| `forms:validate` (SDK 1.4) | `ctx.forms.validate(fields, answers?)`, pure input validation | „Formularfelder und Antworten prüfen“ |
| `media:upload` (SDK 1.4) | Official event gallery only. `ctx.media.prepare`, bounded image routes, `ui.api.upload` and `ui.api.imageUrl` | „Bilder für die moderierte Eventgalerie prüfen und bereitstellen“ |
| `ui:extend` (SDK 1.4) | `ctx.surfaces.dashboard`, `.profile`, `.navigation` | „Startseite, Profil und Navigation ergänzen“ |
| `site:publish` (SDK 1.4) | `ctx.surfaces.site` for explicitly public display data | „Öffentliche MiniPage-Bausteine bereitstellen“ |
| `notifications:send` (SDK 1.4) | `ctx.notifications.send` validates the recipient and target before saving. A plugin page needs its own registered navigation entry. | „Persönliche Benachrichtigungen erzeugen“ |
| `actions:register` (SDK 1.4) | `ctx.actions.register` | „Aktionen für Regeln bereitstellen“ |

Routes, own data, own settings, `member.deleted`, the page/tab, `ctx.audit` and `ctx.log` need no permission. Calendar helpers expose the site zone and validate wall times without reading a member's calendar. Plugins cannot install arbitrary Discord commands or event-page panels.

## Registered surfaces (SDK 1.4)

`plugin-sdk/surfaces.js` accepts at most 24 unique IDs during registration. `host.surfaces(kind, user)` filters metadata by active plugin and member or admin access. Own dashboard and profile cards receive just `{ userId }`. Providers run concurrently with a 750 ms timeout and fail individually. The browser renders escaped text and plain lists. The optional navigation descriptor in `/api/plugins` supplies a tab to a matching `ui.addPage`. Disable removes the active targets and action listeners. Saved widget positions survive deactivation and reactivation.

The MiniPage editor selects an explicitly published static card from `host.publicBlocks()`. The public response includes only its title, text and optional list. Guest requests run no plugin provider or client. See [the SDK example](../howto/write-plugin.md) and [site editor](../modules/site-editor.md).

### Page layout and keyboard controls

The host supplies the page title for `#p/<id>`. Use one visible title, smaller headings inside `.glass-card.card-padded` sections and `.page-actions` for wrapping controls. Spielersuche pairs its own `.page-heading` with the create action and hides the host title only while its page is present. Active plugin styles load together. Scope local selectors to the plugin so Badges and Birthdays can both use their short internal names without affecting each other.

Use native `details` with `summary` for local disclosures. Buttons that control a separate region use `.disclosure-toggle`, `aria-controls` and an updated `aria-expanded`. The host supplies the end chevron and its rotation. Preserve focus when redrawing a control and leave room for the chevron at narrow widths. A return action uses `.btn.btn-back` and a decorative `bi-arrow-left`. An event feedback deep link can return to the feedback overview even if the form has expired. `e2e/officialPluginLayoutState.spec.js` covers the combined official pages at phone and desktop widths.

## Plugin notices and rule actions (SDK 1.4)

`plugin-sdk/notifications.js` checks an active context, the recipient account, stable event key and internal destination. Sources are prefixed with the plugin ID. The official badge and game plugins respect member delivery choices before using their existing DM templates. Other plugins use the `plugin` inbox category.

`plugin-sdk/actions.js` lists data-only action descriptors through `host.actions()`. `validateAction(key, params)` checks fields and returns a sanitized copy without running code. `runAction(key, params)` resolves the enabled plugin and grant anew, runs a validated handler with a five-second timeout and exposes no plugin output. Errors use generic text. The Studio can inspect descriptors against the mock server before creating a test event.

## Hooks

Emitted by the core **after** the write is committed, never awaited by the request; each plugin has its own promise chain (handlers run in emission order, one slow plugin never delays another), each handler gets its own `structuredClone` of the payload, runs in `try/catch` (error → log + `lastError`), > 10 s logs a warning, after 30 s it counts as failed („Hook <name> hat nicht innerhalb von 30 s geantwortet.“ → log + `lastError`) and the plugin's queue goes on — the handler cannot be stopped and keeps running in the background. A plugin registers at most 20 handlers per hook (`MAX_HANDLERS_PER_HOOK`; the 21st makes `register` fail), which bounds the synchronous copies one emission makes. Event payloads: public event shape (`toPublicEvent`, no `checkinCode`) + `origin`.

| Hook | Payload | Emitted by (pinned by `test/pluginHookEmission.test.js`) |
|---|---|---|
| `event.created` | `{ event }` | create (each series date, also `fromPoll`), duplicate, series extension, Discord `/event erstellen` |
| `event.published` | `{ event }` | status becomes `active` from `draft` or new (create as active, `PUT …/status`, `PUT …/:id`, `POST …/start`, Discord draft buttons) |
| `event.updated` | `{ event, changed }` | `PUT …/:id` when a field (other than `updatedAt`) changed |
| `event.ended` | `{ event }` | status becomes `archived` (`POST …/end`, `PUT …/status`, `PUT …/:id`, auto-archive) |
| `event.cancelled` | `{ event }` | status becomes `cancelled` (`PUT …/cancel`, `PUT …/status`, `PUT …/:id`) |
| `event.deleted` | `{ eventId, origin }` | `DELETE …/:id`, series delete (per date) |
| `member.deleted` | `{ userId }` | `DELETE /api/user/account`, after the core purge; reaches every switched-on plugin |
| `registration.corrected` (SDK 1.4, `registrations:read`) | `{ registration, eventId }` | An admin undoes a member's check-in, a single or bulk status decision changes a registration, or a member withdraws (`status: 'deleted'`). The payload excludes guests and form answers. |
| `clock.tick` (SDK 1.4, `clock:tick`) | `{ at }` as an ISO timestamp | The host owns one unreferenced timer. Startup and five-minute ticks use normal queues, timeouts and the enabled check. Re-read delivery consent and deduplicate by local date. |
| `registration.checkedIn` (SDK 1.1, needs `registrations:read`) | `{ registration, eventId }` (`registration` in the shape of `ctx.registrations`) | a member's own check-in after it is stored: `checkInMember` in `utils/checkin.js` (code check-in `POST /api/events/:id/checkin`, Discord „Einchecken“ button) and `PUT /api/admin/registrations/:id/checkin` with `checkedIn: true` without `guestId`; never for a repeat, an undo or a guest (`emitRegistrationCheckedIn` in `coreHooks.js`) |

A new event counts as coming from `draft`, a stored one without status as `active` (ruling R6). The admin system reset emits no hooks. Details per code path: [event-lifecycle](event-lifecycle.md#plugin-hooks).

## Security model

1. **Two trust levels.** Official = reviewed in the repo, shipped with the image. Custom = full process access (files, database, bot token, `require` of anything, including `plugin-sdk/state` — so an enabled custom plugin can also mark other plugins as confirmed) and its `client.js`/`client.css` run unsandboxed in every logged-in member's page (CSRF token and session included, an admin's page with admin rights); the trust dialog says both. The permission list is a declaration for official plugins and a guard rail for honest custom ones, never a wall.
2. **Code only via the server's file system — unless the operator sets `PLUGINS_UPLOAD=true`.** Then an admin can upload a `.dems` with the reset password; a hijacked admin session alone is not enough, a hijacked session plus the reset password is. Without the switch no route writes into `PLUGINS_DIR` (upload, install and remove answer 403), never a URL install; in safe mode nothing can be uploaded. Uploaded code gets full process access like any custom plugin (rule 1). The upload check reads the package, never runs it; its permission check is a developer help — a guard rail, not a wall.
3. **„Offiziell“ comes from the location** (`<app>/plugins`), never from the manifest. An upload only writes into `PLUGINS_DIR`, never into `<app>/plugins`, and refuses official ids. In the Docker image that folder (like all code) belongs to root, so the DEMS process cannot rewrite an official plugin ([docker](../ops/docker.md)).
4. **Custom: trust + reset password + audit** (`PLUGIN_ENABLE`); re-confirmation when version or permissions change; an unset `ADMIN_RESET_PASSWORD` makes switching on impossible.
5. **Disabled code never runs** — no `require` of a plugin that is off or unconfirmed.
6. **Plain-data boundary.** `ctx` and `ui` pass only JSON-able copies (no `req`, `res`, Discord objects, DB handles); official plugins import nothing from DEMS (guard test) → a later out-of-process / iframe isolation can sit behind the same API.
7. **API.** Every route declares `access` (`member`/`admin`, no default); session, CSRF, rate limits, setup/privacy/maintenance gates apply as for core routes; the user comes from the session only.
8. **Data.** Own namespace `plugin:<id>:<coll>` per plugin; events only in the public shape; no raw DB.
9. **Discord.** `allowedMentions: { parse: [] }` always; DMs only to members with a `users` document and through the bot center's DM switch (`sendAutomaticDM`); channel posts only into the channel of one of the plugin's own `channel` settings; ≤ 200 DMs and ≤ 30 posts per plugin per sliding 10 minutes (in memory); link buttons only to `<BASE_URL>/#…`. Roles (SDK 1.1, `discord:roles`): `ctx.discord.listRoles()` (`[{ id, name, color }]`, `[]` while the bot is offline), `addRole(userId, roleId)` / `removeRole(userId, roleId)` → `{ ok: true, changed }` or `{ ok: false, reason }` („Der Bot ist nicht verbunden.“, „Das Mitglied ist nicht auf dem Server.“, „Discord hat die Änderung abgelehnt.“, „Rollengrenze erreicht (bis HH:MM)“); a role the guard refuses (or a malformed role id) throws `PluginDataError` „Diese Rolle darf ein Plugin nicht vergeben.“. The guard (`utils/pluginRoleGuard.js`, see [bot](../modules/bot.md)) runs on the live role before every change: never @everyone, managed roles, `DISCORD_ADMIN_ROLE_ID`, roles at or above the bot, or roles with an administration, moderation (text or voice) or insight right — on the server or through a channel overwrite. ≤ 500 role changes per plugin per sliding 10 minutes. The SDK writes no audit entry per change; the plugin audits its own actions.
10. **Member data.** Reserved field `userId` → account deletion purges it in every plugin (on, off, orphaned) without relying on the author; system reset target `pluginData` (and `users`) wipes all plugin data and settings, `pluginState` stays.
11. **Failure isolation.** Every plugin call is wrapped and gets a timeout: `register` 5 s, `onDisable` 2 s, each hook handler 30 s, each route handler 30 s. Known limit: a synchronous endless loop blocks the whole process ([known-issues](../reference/known-issues.md)).
12. **Static files.** Allow-list (`client.js`, `client.css`, `assets/<name>.{js,css,png,jpg,jpeg,webp,gif,json,woff2}`), no HTML/SVG, no listing, traversal and symlink escapes refused, `nosniff`.
13. **Dependencies.** Official plugins use only Node built-ins and their own files (no `node_modules`, guard test). Custom plugins may bring their own — the operator's risk.
14. **Themes (`theme` permission) — who guarantees what.** `ctx.theme` stores filtered stylesheets in the core-owned collection `pluginThemes/<id>` (unreachable via `ctx.data`). Every stylesheet is checked by `checkThemeCss` (`plugin-sdk/themeCss.js`: ≤ 50 000 characters, no backslashes, balanced `{}`/`()`, only allow-listed functions and at-rules — `url()`, `@import`, `@font-face` refused; a comment does not exempt the name after it, since `center/**/image-set(` is a real `image-set()` for the browser) both when saved and **again when served** by `GET /theme.css` and `GET /theme-preview.css`, so the SDK guarantees no plugin theme can make the browser load external resources even though the CSP has `img-src https:`. Because `ctx.theme` is not request-bound, **password checks and audit logging are the plugin's responsibility**, using the SDK's `password: true` route option (checked by `routes/plugins.js` against `ADMIN_RESET_PASSWORD` with `safeEqual` and stripped from `req.body` before the handler runs; prompted in the browser by `#passwordModal` via `ui.api.<method>(path, body, { password: true })`) and `ctx.audit`. `?design=standard` in the query or hash disables `#custom-theme` before the first paint (`public/design-boot.js`), and `PLUGINS_SAFE_MODE=true` serves an empty `/theme.css`.

A saved empty stylesheet has a `draftAt` timestamp and previews as empty. A missing or discarded draft falls back to the published stylesheet. `ui.theme.showPreview({ refreshOnly: true })` lets autosave refresh a running preview without reopening it after the admin closed the host bar. The [MiniPage editor](../modules/site-editor.md#design-and-templates) uses the same stylesheet for its canvas as the public and member panels.

Admin-side rules (reset password for secrets, audit actions, secrets only as `{ set }`): [security](security.md).

## Bundled plugin behavior in Beta 2

- Event submissions use a separate queue for each proposal. Withdrawal, rejection and event hooks check the current status in that queue. A planned proposal stays linked to its first draft until that draft is deleted. Only the winning decision sends a DM.
- Custom design serializes reads, saves, publication, discard and reset. A save arriving during publication becomes the next draft.
- Feedback excludes private and hidden events from member lists, answers and Discord requests. Before sending, the hook rechecks the stored event. Anonymous admin summaries remain available. Community levels check current visibility before showing a historical event title and keep the original points.
- Group search skips incomplete imported series and accepts statistics without a recent-game list. Background DMs cannot interrupt the round queue. Reputation alerts keep the Components V2 flag and start the 24-hour cooldown only after successful delivery. Rating menus use up to 25 distinct member IDs.
- An already published giveaway without a pending list has no known deliveries to retry.

## Official plugin „Badges“ (SDK 1.4, #162)

`plugins/badges/`: `rules.js` (pure: `validateBadge`, `ruleText`, `countFor`, `dueAwards`, `ICONS` — 52 Bootstrap Icons checked against the vendored font — and the German texts with Discord markdown escaped), `engine.js` (two in-memory queues: every write on `serial`, roles and messages afterwards one at a time on a background effects queue), `server.js` (admin routes below `/api/plugins/badges`: `GET/POST /badges`, `PUT/DELETE /badges/:id`, `GET /badges/:id/holders`, `POST /badges/:id/awards`, `DELETE /badges/:id/awards/:userId`, `POST /badges/:id/roles/retry`, `GET /roles/pending`, `POST /roles/retry`, `GET /meta`, `GET /members?q=`; hooks `event.ended` and `registration.checkedIn`; the profile provider), `client.js` + `assets/view.js` + `client.css` (admin tab „Badges“).

- Data: `badges/<id>` `{ name ≤ 40, description ≤ 200, icon, color, rule, roleId, createdAt/By, updatedAt/By }` (≤ 100), `rule` = `{ type: 'manual' }` or `{ type: 'participations'|'checkins', count 1–1000, category|null }`; `awards/<badgeId>_<userId>` `{ badgeId, userId, awardedAt, awardedBy ('rule' or admin id), revokedAt, revokedBy }`; `grants/<userId>_<roleId>` `{ userId, roleId, given, removePending, updatedAt }` — the plugin gave the role (`given: true`) or found it already there (`false`). A revoked award stays as a tombstone, so a rule never hands it back; awarding by hand again clears it.
- Teilnahme = own registration `accepted` for an `archived` event; Check-in = own `checkedIn` registration of an event that is not `cancelled`; `category` set → exactly that event category. Guest places do not count.
- Triggers: `event.ended` (the event's accepted members), `registration.checkedIn` (that member), creating a rule badge or changing its rule/count/category (everyone, in the background — a **backfill without DM or channel post**, roles yes), awarding by hand. Rules never revoke. One audit entry `plugin:badges:badge.ruleAwarded` per badge and run („Badge „…“: n Mitglieder automatisch ausgezeichnet“); manual actions audit `badge.created/updated/deleted/awarded/revoked`.
- Roles are reconciled, never patched: after every award, revoke, badge deletion, role change or retry the effects queue runs `reconcileRole(userId, roleId)`, which compares „does an active badge of the member carry this role?“ with the grant and gives or takes the role. So the order of changes (a retry clicked twice, a delete while a backfill's gives are queued, a role change mid-run) never leaves a role behind, a role the member had before is never taken (`given: false`), and while another badge carries the role it stays. A give that fails (member left the server, bot offline, role now refused by the guard, role limit) leaves no grant: the card counts the holder as unsynced („Rolle bei n Mitgliedern noch nicht vergeben“ + „Erneut versuchen“). A removal that fails keeps the grant with `removePending: true`; the page shows „Rollen bei n Mitgliedern noch nicht entzogen“ + „Erneut versuchen“ (`POST /roles/retry`), also for deleted badges. On account deletion the core purges awards and grants before `member.deleted`, so **the Discord roles stay** on the member. A role that is also an event role (`assignRoleId`) is allowed, but the editor warns that the event clean-up takes it away. The editor keeps a stored role or category the lists no longer offer („Gespeicherte Rolle (nicht verfügbar)“, „<Kategorie> (kein Event mehr)“), so saving another field never drops it.
- Settings: `announceChannel` (post „**<Mitglied>** hat das Badge **<Name>** erhalten.“) and `dmOnAward` (DM „Du hast das Badge **<Name>** erhalten!“ + „Zum Profil“; manifest settings have no default, so it starts off).
- Profile: active awards as reached badges, rule badges not reached yet with `progress`; manual badges not awarded and revoked ones are hidden.
- Dev seed (`dev/seedData.js`): „Gründungsmitglied“ (manual, awarded to Mori) and „Stammgast“ (from 2 participations).

## Official plugin „Event-Feedback“ (SDK 1.1)

`plugins/event-feedback/`: `rules.js` (pure: window, eligibility, `validateAnswer`, `summarize`, DM text), `server.js` (routes below `/api/plugins/event-feedback`, hooks `event.ended` and `event.deleted`), `client.js` + `assets/view.js` + `client.css` (tab „Feedback“ for every member, badge = open feedbacks). Permissions `events:read`, `registrations:read`, `discord:dm`.

- Rules: event end = `endDate`, else start + 2 h; the window runs from the end (at once when an admin archived the event after its start) until 7 days after the end; an event archived **before** its start is not open until its scheduled end; `cancelled`/`draft` never. Eligible = own registration `accepted`, plus `checkedIn` when check-in was **used** at the event (`checkinEnabled` and at least one registration checked in — a duplicated event keeps `checkinEnabled` without a code, so nobody could check in); guests never. Checked live on every request.
- Data: `answers/<eventId>_<userId>` `{ eventId, userId, rating 1–5, comment ≤ 1000, createdAt, updatedAt }` (purged on account deletion); `requests/<eventId>` `{ eventId, sentAt, count }`.
- `event.ended` fires when the event is archived — automatically 24 h after the end, or at once via „Beenden“ — so the DM usually arrives a day after the event. An event archived before its start is skipped (no request stored, a real end later asks). Otherwise once per event (a `requests` doc exists → nothing, also after re-archiving) the eligible members get the DM „Wie war **<Titel>**? Gib dem Team kurz Feedback – das dauert nur ein paar Sekunden.“ + „Feedback geben“ → `#p/event-feedback/<eventId>`, unless the setting `noDm` („Keine Feedback-Anfragen per DM senden“; settings have no defaults, so DMs start on). The request is stored also with `noDm`, so switching DMs on later sends nothing old; a window that already closed (archived long after the end, e.g. after downtime) is recorded without DMs. Beyond the SDK's 200 DMs per 10 minutes the rest is dropped; the tab still shows the open feedback. `event.deleted` removes the event's answers and request.
- Member routes: `GET /mine` (`open` events, `done` answers with `editable`), `GET /events/:eventId/mine`, `PUT /events/:eventId/mine` (`{ rating, comment }`; 403 „Für dieses Event kannst du kein Feedback geben.“, 409 „Die Feedback-Zeit für dieses Event ist vorbei.“, 400 for the answer, 404 „Event nicht gefunden.“).
- Admin routes: `GET /summary` (ended events the plugin asked about or that have answers — past events from before the plugin stay out — newest first, at most 100: `count`, `eligible`, `average`; plus averages per category over these rows; registrations are grouped by event once, so it stays fast with thousands of events) and `GET /events/:eventId/summary` (`distribution`, `comments` as `{ rating, comment }` sorted by rating). **No user ids, names or times** in any admin answer; „anonym“ means „ohne Namen“ — with very few answers an admin who knows the attendees can still guess.
- Dev seed: Lena (5, „Super Orga!“) and Tom (4) answered for the archived summer party.

## Optional games and member plugins (SDK 1.4)

Each package has an independent switch, manifest, client, server and namespaced store. The four require no external service. Personal records carry a top-level `userId`, so account deletion purges them even with the plugin switched off.

### Tournaments

`tournaments` imports the revision and position of each confirmed, occupied team as a stable key. The adapter checks the current event registration grant on each write and discloses no roster. One bracket per event retains its seed order, team labels and results. Top seeds receive byes. Later rounds wait for both winners. Corrections invalidate only played descendants, require confirmation and hide the edited bracket until the next publication. A stale revision cannot overwrite another result. Members see only published results for currently visible active events.

### Giveaways

`giveaways` records a draft, start, end and one draw. Administrators may require the configured Discord role at entry. Participants can withdraw until closure even if they lose the role. The first access after expiry or an explicit early close freezes opaque ticket keys. The draw samples without replacement and persists before responding. Repeated calls return the stored result. Only the administrator sees the preview. Publication resolves names from surviving tickets and can queue notices through member delivery preferences. A retry reuses the draw and each winner's delivery key.

### Birthdays

`birthdays` links the member's profile to an opt-in editor for day, month, visibility and a separate personal greeting. The monthly calendar and 14-day dashboard list include shared dates only. Local dates follow the server zone, including year boundaries and leap years. Withdrawal clears both consents and retains the private date. Deletion removes the date and greeting preference. A clock tick rechecks consent before delivery and uses a local-day receipt and stable notification key.

### Community levels

`community-levels` awards separate check-in and confirmed participation credits. Ended events require accepted registrations and, if check-in was enabled, recorded attendance. Reconcile one source per event, member and activity kind. Replay preserves the original credit. Corrections, withdrawal, cancellation and event deletion append a reversal at the original amount. Threshold changes take effect immediately. Point values apply to future credits. The profile and account show private totals and activities. The top 25 ranking requires both administrator activation and member consent and exposes only display name, level and total. No badges or roles change.

## Optional community plugins (SDK 1.4)

Enable each independently under „System › Plugins“. All three start disabled on a fresh instance, including dev mock. The SDK keeps routes and UI behind the active plugin check. Deactivation retains data. The Studio request inspector omits request and response bodies for the private gallery and application routes.

### Community goals

`plugins/challenges` exposes a page and a dashboard card. Admins set a positive target, an inclusive start, exclusive end, and audience. The community sees aggregates. A participant-only goal counts a single event and is visible only to accepted participants and administrators. No leaderboard, member IDs or contributor lists leave the plugin.

Hidden or private events never contribute to community counters or trigger milestones. Their participant goals disappear from member pages and dashboard cards. Administrators can still manage them.

Progress is rebuilt from accepted registration IDs. Check-ins use `checkedInAt`. Confirmed attendance uses archived event end times, or the start when no end was recorded. Events with check-in enabled also require that confirmation. Drafts and cancellations never count. Repeated hooks and restarts therefore preserve the count while corrections can lower it. The hook queue serializes milestone writes. `reachedAt` records the first crossing independently of delivery. The optional Discord alert requires a configured channel and explicit selection for a community goal. `noticeClaimedAt` precedes the send and `notifiedAt` records a confirmed send. An ambiguous delivery is never retried. Paused goals disappear from member views. The dashboard hides when no active goal is visible.

### Event gallery

`plugins/event-gallery` accepts up to twelve images per confirmed participant and event. Owners supply an alternative text and choose participants or all members. The SDK shares the media library's 5 MB input limit, format and dimension checks, orientation correction, metadata removal and WebP preview generation. Gallery uploads have no catalogue entry in `siteMedia`. Nothing is published to the public site or copied to event reports.

Only the submitter and administrators can see pending or rejected items. Administrators decide once. An approval exposes the selected audience only. Album lists and both file routes check the viewer, current event and approval on every request. Files are private and non-cacheable. Revocation by the owner or removal by an administrator removes the catalogue entry before deleting the payload. Event deletion removes both. The SDK's account deletion also covers both records.

An event marked `private`, `isPrivate`, `hidden` or `visibility: "private"` is unavailable to members even after approval. This includes the album, uploads, previews and original files. Administrators retain moderation access and owners can still withdraw their own images.

### Applications

`plugins/applications` stores immutable form versions. Administrators choose one reviewer role or the administrator group and set the opening and closing times in the instance time zone. The closing instant is excluded. Fields have distinct labels and can require text, longer text or confirmation. Submissions retain the original form version, labels and reviewer role even after a form edit. The SDK reuses the registration answer sanitizer and required-field checks.

Only the owner and the assigned reviewer group may view an entry. Explicit role selection excludes admins without that role. Self-review is blocked. The reviewer starts the review, then accepts or rejects. Withdrawals before a decision hide the entry from reviewers. A serialized revision check detects competing decisions. Applicants receive the decision feedback and never the internal note. Personal inbox notices contain the status and a guarded link to the plugin. No role is assigned automatically.

**Deletion after closure.** In „Bewerbungen“, choose „Löschen“ on an accepted, rejected or withdrawn own entry and confirm. Assigned reviewers can also delete decided entries under „Zur Prüfung“. This removes the answers, note and feedback together. A form version contains no answers. Administrative audit entries and status notices carry no application text. Ordinary account erasure also removes all owned submissions.

## Data and privacy

- Documents: `ctx.data` → collection `plugin:<id>:<coll>`; the host records each used `coll` in `pluginState/<id>.collections` before the first write, so purge and „Daten löschen“ find it.
- Account deletion removes documents owned by the top-level `userId` even while plugins are off. The active Spielersuche handler also clears legacy references in shared records. If Spielersuche is disabled or safe mode is active, `purgeInactiveGames` performs that cleanup without executing plugin code.
- Settings: `pluginSettings/<id>` `{ values }`; secrets are readable only through `ctx.settings.get()` on the server.
- System › Plugins shows above the list: „Plugins können Daten von Mitgliedern speichern. Erwähne eingeschaltete Plugins in deiner Datenschutzerklärung.“ DEMS writes no privacy text for plugins; the operator must.

## Limits (SDK 1)

| What | Limit |
|---|---|
| `register(ctx)` / each `onDisable` | 5 s / 2 s |
| slow hook warning / hook timeout | 10 s / 30 s (then the queue goes on; the handler keeps running) |
| route handler | 30 s, then 504 |
| handlers per hook | 20 per plugin |
| DMs / channel posts | 200 / 30 per plugin per 10 min; text 1–2000, link label 1–80, link URL ≤ 512 |
| role changes (SDK 1.1) | 500 per plugin per 10 min (every `addRole`/`removeRole` that reaches the bot, also a refused one) |
| route path | starts with `/`, ≤ 200 characters, no `*`, `?`, `#` or whitespace; same method + path twice → `register` fails |
| collection name / doc id | `^[a-z][a-zA-Z0-9]{0,31}$` / 1–128 characters without `/` |
| setting value (text types) | ≤ 4000 characters |
| origin `ref` | 1–100 characters |
| client page / tab | one page per plugin, tab label ≤ 30 |
| profile badges (SDK 1.1) | one provider per plugin, 2 s per profile call, ≤ 50 badges; `id` `[a-zA-Z0-9-]{1,40}`, `name` 1–40, `description` ≤ 200, `icon` `bi-*`, `color` `#rrggbb`, `progress` 0–1 |

## Where the code differs from the spec

- Files live in `plugin-sdk/` (not `plugins/loader.js` / `utils/pluginHooks.js`); `plugins/` holds only plugins.
- `ctx.events.get/list` return events of **every** status (drafts included) in the public shape + `origin` — server code the admin enabled.
- `ctx.profile.badges(provider)` (SDK 1.1, no permission, once and only during `register()`): `GET /api/user/profile` calls `provider({ userId })` of every switched-on plugin in parallel after the built-in badges, 2 s each (host `profileProviders()`, none in safe mode); a throw, a timeout („Profil-Badges haben nicht innerhalb von 2 s geantwortet.“) or a non-list answer („Profil-Badges müssen eine Liste sein.“) leaves that plugin out and sets `lastError`, the profile always answers. Each entry is checked and copied (`{ id: 'p:<plugin>:<id>', name, description, icon, color?, unlocked, progress? }`), an invalid one is dropped alone; `renderBadgeList` escapes the texts.
- `ctx.registrations.list({ eventId, userId } = {})` (SDK 1.1) returns `{ id, eventId, userId, status, source, createdAt, checkedIn, checkedInAt, slotId }` sorted by `createdAt` (missing values `null`, `checkedIn` always a boolean) — never form answers, guests, guest check-ins, offers or `checkinInvitedAt`; a filter that is no document id matches nothing.
- `ctx.routes.*` and `ctx.hooks.on` work only while `register()` runs; later calls throw.
- A grown permission list of an official plugin is not marked in the list (it just keeps running).
- The prefill of `ui.openEventEditor` uses the editor's draft fields (`startDate`, not `start`).
- „Event einreichen“ rejects with an inline form (ruling R10), not a dialog.
- A route handler returning `undefined` answers `{ success: true }`.

## Type description

`plugin-sdk/types/dems-plugin.d.ts` declares `ctx` (`DemsServerContext`) and `ui` (`DemsClientUi`) with German JSDoc and `@permission` tags for editor completion (plugin studio). `test/pluginTypes.test.js` fails when it drifts from the real objects (member paths two levels deep) or when a tag disagrees with the permission scanner; add a member to the SDK and to the `.d.ts` together.

## SDK 1.4 and Spielersuche 1.7

Spielersuche is the visible name of the official plugin `spielesuche`. The id stays in routes, data, settings and the folder.

The board intersects game, platform, language and style filters with the current occupancy. Public cover and banner IDs are optional. Older templates retain their icon and color, and a board refresh leaves the personal draft intact. The “open rounds” and “squads” widgets resolve live data through the dashboard registry. A delegated `games.manage` grant covers moderation independently of event creation.

Private availability uses local weekday intervals and an IANA zone. Split overnight intervals at midnight for overlap checks. Match only confirmed contacts with opt-in on both sides and common games, platforms, languages and time. Suggestions never send invitations. Weekly series keep 2–12 local starts, stable occurrence IDs, consumed dates and skips. The next eligible date is materialized when the host has no active round. A restart reuses the saved ID. A nonexistent local start fails validation.

The host can review a live round or a recent closed source for up to 24 hours. An administrator opens the full editor. An event manager opens the scoped editor. A member can submit a proposal only with Event einreichen active. The server projects title, note, dates, places, category and a currently public banner. Accounts, votes, rosters and chat stay out of the draft. A shared lock and persisted origin guard both direct creation and the takeover of `game-<ref>` proposals. Insights count a linked event and round once in their combined total.

Across supported manifests the host validates stored required values before loading code and before switching on. An incomplete plugin stays off until an admin saves the missing values and enables it. Existing values survive, including secrets. The system reset disables plugins that would lose required fields. The `category` setting requires SDK 1.3 or later.

Official plugins with `discord:groups` register `ctx.discord.groups(provider, commands)` during registration. The host exposes only enabled providers. The bot requests an array of active resources without arguments or supplies an interaction with user, roles, admin status, command, options, action, target, all chosen `values` and submitted form `fields`. The bot accepts settings changes only from DEMS administrators and saves validated manifest settings. DM and log messages with a `group` become Components V2 built by `groupMessage()` in `plugin-sdk/discord.js` (invite with „Dabei“, reputation alert with „Sperren“/„Ignorieren“, rating with the multi-selects „Positiv bewerten …“ and „Negativ bewerten …“ for up to 25 fellow players) and keep the existing permission checks and quotas; a DM accepts only `join`, `rateUp`, `rateDown` and the buttons `up`/`down` of older DMs. Custom plugins cannot register a group provider.

### Setup and usage

The Spielersuche board groups rounds by start time, with active rounds first and planned rounds below. Each section counts matching rounds and disappears when empty. The visible board conditionally refreshes open rounds every 20 seconds via `ui.api.watch`. It pauses while the manage dialog is open, a mutation is pending or another panel is shown. Members can search by game or platform and filter by active rounds, future starts, free seats or their own rounds. The board uses three, two or one cards per row depending on the viewport. Each card (`assets/board.js`) shows the shared subtitle, the players as an avatar stack, the DEMS capacity bar and one main action for the viewer: join or preregister, „Dabei“ with leave or cancel, „Voll“, or „Verwalten“ for the host. „Details“ only informs (facts, note, time, shop link, players with gamertags, host statistics, „Melden“; admins get „Moderieren“). „Verwalten“ and „Moderieren“ open a native `<dialog>` that keeps its controls during refresh: the host extends, uses Spotlight, toggles voice and removes players, admins remove and ban; „Runde beenden“ asks in place inside the dialog. Open ratings of the last 24 hours appear as cards above the rounds with +1/−1 per player until everybody is rated. New round opens a separate form (`assets/create.js`) with searchable quick start, optional scheduling and personal templates. Switching between board, form, profile, rankings and administration keeps the draft until submission or leaving the plugin. The profile (`assets/profile.js`) is one form with one „Profil speichern“: five gamertag fields (other stored parts are kept), visibility, the ten post colours as swatches plus an own colour, game alerts and squad; unsaved changes are marked and the polling leaves them alone, the role buttons act at once. Rankings display member avatars. Only admins see the management section (`assets/admin.js`): reports and bans with names and avatars, a member picker for bans, export and erasure, statistics as bars and a link to the shared game presets.

In Spielersuche → Verwaltung → Vorlagen verwalten, admins search shared presets by game or platform, add games, edit or rename a preset in place, and delete it after confirmation. The editor (`assets/catalog.js`) can also copy a round draft. It keeps its own inputs across board refreshes and leaves the round draft and personal templates untouched. A preset includes the game, platform, seats, duration, note, shop link, voice preference and up to three selection fields with up to 25 choices each.

On save, the editor marks invalid game names, seat counts and selection fields with inline messages, focuses the first error and rechecks on input. Failed save and delete requests keep the draft open and show a persistent alert next to the actions until the next attempt or reopening the editor.

The preset editor’s „Darstellung“ section (`assets/appearance.js`) previews a Bootstrap icon and background colour. Admins browse 48 icons per page, search by Bootstrap name (with or without `bi-`) or common German keywords, choose a swatch or a custom colour and reset both values. The client fetches the icon list once on first use from the admin-only `GET /icons`. The plugin bundles the sorted icon names in `icons.json` so the server can validate them without accessing the host filesystem outside the plugin. When updating Bootstrap Icons, regenerate that array from the `.bi-<name>::before` selectors of the pinned stylesheet. `test/gameFinder.test.js` checks the list against the installed font CSS.

Presets optionally store `icon` (name without prefix) and `iconColor` (six-digit hex with #). Empty strings clear the overrides. The catalog, web quick start and round cards use the current preset by case-insensitive game name. The icon foreground adapts to the background for contrast. Without overrides, existing game symbols and theme colours still apply. The Discord post colour remains a personal setting.

The shop link is optional. The admin board supplies `shopHosts` from the server validator. The preset editor flags invalid links before submission and keeps the draft intact. The server independently checks HTTPS, credentials and allowed hosts.

The web quick start and Discord interface share `catalog/games` (20 bundled games by default, up to 50). The admin-only `presetSave` and `presetDelete` actions on `/play` check permissions and audit changes in `profile.js`. The editor sends the original preset for updates and deletions so the server can reject stale edits. Creation sends `original: null` and names must be unique regardless of case. Existing rounds are unaffected.

Discord messages use Components V2 like the event announcements. Public posts show join or preregister, leave or cancel, „Verwalten“ and report; the provider post carries the shared wording (`subtitle`, `facts`, `comment`, `vacancy` from `plugins/spielesuche/labels.js`), `count` and `hostAvatar`, and the web board gets the same labels plus `players[].avatar`. Joins receive a private link when a room is available.

Creating in Discord: a game from the interface menus, „Eigenes Spiel“ (form: game, platform, seats, note) or `/spielersuche starten` opens a private preview that looks like the later post (`plugins/spielesuche/draft.js`, in memory, private to its author, five minutes after the last change, consumed once). Menus below it set mode options, seats, start (Sofort, in 15/30 minutes, in 1/2 hours, 18/19/20/21 Uhr as the next such time in the server time zone, labelled „heute“/„morgen“) and duration; „Details …“ opens a form for platform, note, shop link and a free start time (20:00, +2h, ISO; up to 30 days ahead). Every choice updates the preview in place. „Veröffentlichen“ replaces it with „Runde veröffentlicht“, a jump link „Zum Post“ (once the post exists) and „Verwalten“; a start in the future makes a scheduled round with early registration.

Managing: „Verwalten“ on the public post, the private control message, the reminder and `/runde verwalten` open the same private menu, which updates in place: the host gets +10/+30 minutes/+1 hour, Spotlight (disabled with the next time while on cooldown), voice on/off, „Runde beenden“ and a „Teilnehmer entfernen …“ select; moderators get only removal and closing; everybody else gets „Nur die Spielleitung oder die Moderation kann diese Runde verwalten.“ The slash command also works for scheduled games and servers without rooms, and moderators may target a host with `leitung`. Both the website and Discord ask for confirmation before ending a game. The server checks authorization again on confirmation. „Melden“ on the post opens a short form („Was ist los?“). Profile, rankings, lists, templates, game alert, squad, ban list and the Fun-KI status come as private containers with a heading.

System → Plugins groups configuration into setup, channels, roles, Spotlight, moderation and Fun-KI. The optional `chatGrace` select defaults to five minutes after closure and also supports immediate deletion, 10, 15 or 30 minutes. The grace period applies to private text chats. Occupied voice rooms survive round closure until empty.

- In System → Plugins select distinct board and interface channels and save before enabling Spielersuche. Alternatively tick the automatic setup option and save. This fills missing fields for the Spielersuche category, #spielersuchen and #interface. New channels inherit the category permissions. Manual category selection is optional and applies to newly created rooms. Administrators may also run `/spielersuche-admin setup` after activation. Private rooms, a self-service role, initial role mention and a private log channel are optional. The role guard applies and the moderation role must differ from the self-service role.
- Five bundled slash commands (`plugins/spielesuche/commands.js`, `route()` maps command + group or subcommand to an internal operation): `/spielersuche` (`starten` with optional start, `liste`, `wiederholen`, `vorlage …`, `melden`), `/runde` (`verwalten`, `verlängern`, `spotlight`), `/spielprofil` (`anzeigen`, `gamertags`, `farbe`, `alarm …`, `squad …`, `rangliste`, `rolle`), `/spielersuche-mod` (`sperren`, `entsperren`, `sperrliste`; visible to all, the server checks the moderator role) and `/spielersuche-admin` (`setup`, `moderation`, `ki …`, `neu-laden`, `zurücksetzen`; `default_member_permissions` ManageGuild hides it from members, server owners can allow the DEMS admin role under Server Settings → Integrations, the server still checks `hasAdminRole`). `bot/groupInteractions.js` reads subcommand groups as `options.group` + `options.sub`.
- The web page and Discord share one roster. A member can lead one search at a time, with 2–50 seats and 10 minutes to 24 hours per initial search. No server-wide plan limit. A new search can start once per minute per host. Scheduled groups support early registration. The bot opens rooms at the start. Time options include +2h, 20:00 in the server time zone and ISO timestamps.
- `/spielersuche vorlage` manages three named personal templates plus the previous search. `/spielprofil squad`, `/spielprofil alarm` and `/spielprofil rolle` control up to ten invitees, twenty watched games and a role. DMs require a known DEMS member and enabled notifications.
- `/runde spotlight` promotes a round for one hour. In System → Plugins → Spielersuche, admins can set an optional per-host cooldown (`spotlightCooldown`, a choice in minutes from 5 minutes to 48 hours, disabled by default). It starts when the promotion expires or the round ends early. The web board and Discord share this cooldown across rounds. The host sees the next available time on the board. The `spotlights` collection stores the last promotion end per host for closed rounds.
- `/spielprofil farbe` sets the post color. `/spielprofil anzeigen`, `gamertags` and `rangliste` expose profile, visibility and stats. All options are free of entitlement checks. A participant may vote once per peer per game after the start, including for 24 hours after closure. The rating DM after a round („Runde beendet: …“, deadline as a Discord timestamp) takes several players per choice (`rateUp`/`rateDown` with `values`; already rated players are skipped) and updates in place: rated players leave both menus, and the last one turns it into a thank-you. `/board` lists open ratings in `history[]` with `players[].avatar` and `players[].vote` (1, −1 or null) for the web page.
- `/spielersuche melden` and the website collect feedback. `/spielersuche-mod` supports moderation. Administrators manage the moderator role, log channel and reputation threshold using `/spielersuche-admin moderation` and the Fun-KI with `/spielersuche-admin ki`. Alerts have a 24-hour cooldown per member. `/spielersuche-admin neu-laden` refreshes the interface. `/spielersuche-admin zurücksetzen` with the confirmation word `SPIELERSUCHE` ends searches, deletes setup-owned channels, disables the plugin and clears its settings. It does not remove shared roles, pre-existing channels or member data.
- The web admin area handles reports, bans and statistics. Per-member data export and erasure also require the admin reset password. The plugin uses userId for purge and removes references in other members' squads, reviews and votes on member.deleted. Closed game metrics store game, platform, start and headcount. Rating opportunities expire after 24 hours. DEMS handles authentication, bot identity, provider configuration and auditing. No separate MongoDB, payment service, web accounts or guild selector.

## Official status integrations (SDK 1.4)

`game-status` and `streaming` are independent opt-ins. The host adapters in `plugin-sdk/statusSources.js` and `statusHttp.js` implement the fixed [operator configuration](../ops/configuration.md#optional-game-and-streaming-sources). The SDK's `ctx.sources` gives no credentials, arbitrary destination or generic HTTP client. `gameStatus()` checks `network`, `game-status:read` and the active official identity. `publicGameStatus()` additionally checks `site:publish` at registration. Only explicitly released server summaries can reach this static MiniPage block, which a site editor must still publish. Public reads run no plugin code. Stale data expires after six minutes.

`streams()` requires `network`, `streams:read` and the active official `streaming` host. Its dashboard can carry up to six validated Twitch logins with labels. The core constructs the external links and expires the card after two minutes. Broadcast alerts use `notifications:send` and a private navigation target. A member must opt in per approved channel. The plugin stores the last session per user and channel and passes the broadcast ID as an idempotency key. Quota errors and unavailable credentials drop live cards and show a German explanation. No stream media are embedded.

## Private support tickets (SDK 1.4)

Only the official `support-tickets` plugin can use `discord:support`. The plugin is off by default. In System › Plugins select a dedicated support role and optionally a restricted text channel. Without the role, authenticated creators still see their own requests. An administrator without the role cannot inspect other people's tickets. The SDK performs a fresh membership and role lookup before access and sends only a neutral button to a verified destination. See [private Discord interactions](discord-integration.md#private-support).

A ticket stores its owner as `userId`, category, optional assignee, status, timestamps and ordered messages. Website and Discord writes share a queue, source IDs and a duplicate guard. Members may open up to three requests per hour and each thread holds up to 200 messages of up to 1,400 characters. Team members can claim, release, answer, close or reopen. A creator may close their own request. Internal notes are web-only for the current team. Logs omit private payloads. The Studio sees neither the path ID nor the request or response body. Removing the support role takes effect on the next access and stale readers clear on the next visible refresh.

Open requests remain available until closed or the owner deletes their account. Closed requests stop appearing 30 days after closure and the next five-minute tick erases them. While the plugin is disabled, background deletion pauses until reactivation. Account deletion purges owner-keyed documents even when the plugin is off. The active member-deletion hook also removes the former support member's contributions and assignments. An admin can erase all plugin data through the existing plugin management controls.
