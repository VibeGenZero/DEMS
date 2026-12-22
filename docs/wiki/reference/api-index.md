---
id: api-index
title: API index — every HTTP endpoint
type: reference
tags: [api, endpoints, rest, index, routes]
sources: [server.js, routes/plugins.js, routes/pluginStatic.js, routes/pluginTheme.js, routes/adminPlugins.js, plugins/custom-design/server.js, routes/setup.js, routes/auth.js, routes/events.js, routes/user.js, routes/notifications.js, routes/site.js, routes/siteEditor.js, routes/admin.js, dev/devAuth.js, routes/adminPermissionRoles.js, routes/siteMedia.js, routes/communityProfile.js, routes/adminCommunity.js, routes/community.js, routes/siteDesign.js, routes/communityGroups.js, routes/management.js, routes/adminConfigTransfer.js, routes/managementTasks.js, routes/insights.js, routes/adminAudit.js, routes/adminBackups.js, routes/userSessions.js, routes/adminRules.js, routes/discordDigests.js, routes/messageTemplates.js, routes/communityApp.js, routes/offlineEvents.js, routes/webPush.js, plugins/challenges/server.js, plugins/event-gallery/server.js, plugins/applications/server.js]
depends_on: [routes-auth, routes-events, routes-admin, routes-user, site-editor, server]
see_also: [request-lifecycle, add-api-endpoint]
---
# API index — every HTTP endpoint

> TL;DR: One line per endpoint with its guard and the node that documents it. Guards: `—` public, `U` logged-in user (`requireAuth`), `A` admin (`requireAuth` + `requireAdmin`). All mutating `/api/*` calls also need the `X-CSRF-TOKEN` header. While a privacy policy waits for the member's consent, `U` and `A` endpoints answer 403 `privacyRequired` ([auth-session](../concepts/auth-session.md#privacy-consent-138)).

## server.js — [server](../modules/server.md)

| Method | Path | Guard |
|---|---|---|
| GET | `/healthz` | — |
| GET | `/uploads/banners/<uuid>.<png\|jpg\|gif\|webp>` (W-12, uploaded banners, read-only, no session; other names 404) | — |
| GET | `/calendar/<token>.ics` (calendar subscription of one member, iCalendar; no session, the secret in the path is the key; own rate limits; unknown links 404) | — |
| GET | `/api/csrf-token` | — |
| GET | `/api/maintenance/status` | — |
| GET | `/api/status` (service status for members: `{ overall, services: [{ id, label, state, message }] }`, [service-status](../concepts/service-status.md)) | — |
| GET | `/api/privacy` (#138: current privacy policy `{ markdown, version, updatedAt }`, 404 without one) | — |
| GET | `/api/server-info` (`{ serverName, iconUrl, guildId, debugMode, boot: { text } (boot screen text, `utils/bootText.js`; `DEM_SYSTEM` in the error fallback), ai: { memberAssistant, assistantName, teaserText, adminAssistant } }`; `ai` also in the error fallback, all off; `devMock: true` only in dev mock mode) | —
| GET | `/api/updates` | — |
| GET / HEAD | `/plugins/:pluginId/<client.js\|client.css\|assets/<name>>` (client files of switched-on plugins, `routes/pluginStatic.js`; allow-list, creates no session; anything else plain 404) | — |
| GET | `/manifest.webmanifest` and `/app-icons/192.png` or `/app-icons/512.png` use published branding | — |
| GET | `/theme.css` (published stylesheets of enabled plugins with `theme`, `routes/pluginTheme.js`; re-checked with `checkThemeCss`, ETag + `Cache-Control: no-cache`, creates no session; empty in safe mode) | — |
| GET | `/theme-preview.css` (like `/theme.css`, with a plugin's draft replacing its published sheet; `Cache-Control: no-store`; non-admins get 404) | A |
| GET | `/api/plugins` (client list of switched-on plugins: `[{ id, name, version, official, permissions, client, css, navigation? }]`; `[]` in safe mode or before the host is ready) | U |
| any | `/api/plugins/:pluginId/{*splat}` (dispatcher for `ctx.routes.*`, `routes/plugins.js`; off or unknown plugin 404 `Plugin nicht gefunden.`, unknown route 404 `Nicht gefunden.`, routes with `password: true` also check `req.body.password` against `ADMIN_RESET_PASSWORD` and strip it before the handler) | U or A, per route `access` |
| GET | `/{*splat}` (SPA fallback) | — |

## /api/dev — dev panel (mock mode only)

Mounted only with `DEV_MOCK=true` (`dev/devRoutes.js`, [dev-mock-mode](../modules/dev-mock-mode.md#dev-panel)); every persona (U), mutations need CSRF.

| Method | Path | Guard |
|---|---|---|
| GET | `/api/dev/state` (`{ simulations, services: <admin snapshot>, maintenance: { plannedMaintenance, plannedMaintenanceStart, plannedMaintenanceEnd }, release: <newest updates.json release> }`) | U |
| PUT | `/api/dev/services/:id` (body `{ state: 'ok'\|'degraded'\|'down' }`; 400 „Unbekannter Dienst oder Zustand.“) | U |
| POST | `/api/dev/services/check` (runs every check) | U |
| POST | `/api/dev/maintenance` (body `{ startInMinutes ≥ 0, durationMinutes > 0 }`; 400 „Ungültige Minutenangabe.“) | U |
| DELETE | `/api/dev/maintenance` | U |
| POST | `/api/dev/reset` (wipe + reseed, sessions stay; `{ counts }`) | U |
| GET | `/dev/console/` (code executor page, own CSP with `'unsafe-eval'`) | — |

## /api/setup — setup wizard (#138, `routes/setup.js`, [security](../concepts/security.md#first-run-setup-138))

Only in setup mode (afterwards 409 `Die Einrichtung ist bereits abgeschlossen.`); `P` = session that entered the setup PIN (else 403). In setup mode every other `/api/*` and `/auth/*` path except `/api/csrf-token`, `/api/server-info`, `/api/maintenance/status`, `/api/status`, `/api/privacy` and `/api/updates` answers 503 `{ error: 'DEMS ist noch nicht eingerichtet.', setupRequired: true }`.

| Method | Path | Guard |
|---|---|---|
| GET | `/api/setup/status` → `{ required, unlocked, locked, httpsRequired (production over plain HTTP), defaults: { BASE_URL, TIMEZONE } }`, with `P` also `discordDone`, `values` (non-secret), `secretsSet`, `aiProviders` (`[{ id, label, defaultBaseUrl, keyRequired }]`) | — |
| POST | `/api/setup/unlock` `{ pin }` (5 attempts / 15 min / IP → 429; new session) | — |
| GET | `/api/setup/invite-url?clientId=` → `{ url }` | P |
| POST | `/api/setup/discord-permissions` previews `{ announceChannelId, eventCategoryId, threadSync }` after the Discord step. Locked settings take precedence. | P |
| POST | `/api/setup/discord` `{ clientId, clientSecret, botToken, guildId }` → `{ guildName, roles, channels, categories }`; 400 names the guide step, `inviteUrl` when the bot is not on the guild. Discord OAuth throttling returns 429. A 502 distinguishes OAuth transport errors (15 s timeout) from bot login or gateway readiness failures (30 s timeout). | P |
| GET | `/api/setup/guild` → roles, channels, categories again | P |
| POST | `/api/setup/ai/test`, `/api/setup/ai/models` `{ provider, baseUrl, apiKey, model }` → same answers as `/api/admin/ai/test` and `/api/admin/ai/models` (optional step „KI") | P |
| POST | `/api/setup/complete` `{ baseUrl, serverName, timezone, adminRoleId, announceChannelId, eventCategoryId, threadSync, adminResetPassword, aiProvider?, aiBaseUrl?, aiApiKey?, aiModel?, privacyMarkdown? }` → `{ success, restartRequired }`; AI values only with a provider, which needs a model (400); ends setup mode and the session | P |

## /auth — [routes-auth](../modules/routes-auth.md)

| Method | Path | Guard |
|---|---|---|
| GET | `/auth/discord` | — |
| GET | `/auth/discord/callback` | — |
| GET | `/auth/me` (current user with effective `permissions`, scoped `sessionRef`, or null) | — |
| GET | `/auth/session` (active flag and, if signed in, the current device reference) | — |
| POST | `/auth/logout` | — (CSRF token) |
| GET | `/auth/dev-login`, `/auth/dev-login/:personaId` | — (only with `DEV_MOCK=true`) |

## /api/events — [routes-events](../modules/routes-events.md)

| Method | Path | Guard |
|---|---|---|
| GET | `/api/events` | U (non-active `?status=` → A) |
| GET | `/api/events/series/:seriesId` | U (draft/archived only for A) |
| POST | `/api/events/:id/checkin/qr` | U, own accepted place |
| GET | `/api/event-management/:id/teams`, `/api/event-management/:id/attendance` | registration manager |
| POST | `/api/event-management/:id/teams/preview`, `/api/event-management/:id/teams/confirm` | registration manager |
| POST / DELETE | `/api/event-management/:id/attendance/qr` | registration manager |
| GET | `/api/event-reports`, `/api/event-reports/:id` | eligible member, published only |
| GET / PUT | `/api/event-management/:id/report` | event editor after event end |
| POST / DELETE | `/api/event-management/:id/report/publish` | event editor |
| GET | `/api/events/:id/share-qr`, `/api/events/:id/conflicts` | U |
| GET | `/api/event-management`, `/api/event-management/:id` | U, authorized dates only |
| POST | `/api/event-management` | `events.manage` |
| PUT | `/api/event-management/:id` | event editor |
| GET / PUT | `/api/event-management/:id/registrations` (PUT adds `/:registrationId`) | registration manager for this event |
| GET | `/api/events/live`, `/api/events/live?id=…` | U, private conditional occupancy and own state |
| GET | `/api/events/form-options` | U |
| GET | `/api/events/:id` | U (draft/archived → 404 unless A; same for every `/:id` route) |
| POST | `/api/events/:id/ask` (`routes/eventAsk.js`, mounted before `routes/events.js`; body `{ question, history }`; JSON errors 400/404/429/500 before the stream, otherwise `text/event-stream` with `token` / `done` / `error` events; feature off → 404) | U + CSRF |
| POST / DELETE | `/api/events/:id/register` | U (POST also maintenance gate) |
| PUT | `/api/events/:id/register/slot` | U (+ maintenance gate) |
| POST | `/api/events/:id/register/confirm` | U (+ maintenance gate) |
| GET | `/api/events/:id/my-registration` | U |
| GET | `/api/events/:id/participants` | U |
| POST | `/api/events/:id/checkin` | U |
| GET / POST | `/api/events/:id/comments` | U |
| DELETE | `/api/events/:id/comments/:commentId` | U (owner or admin) |

## /api/polls — [routes-polls](../modules/routes-polls.md)

| Method | Path | Guard |
|---|---|---|
| GET | `/api/polls` | U |
| GET | `/api/polls/:id` | U |
| PUT | `/api/polls/:id/vote` | U (+ maintenance gate) |

## /api/user — [routes-user](../modules/routes-user.md)

| Method | Path | Guard |
|---|---|---|
| POST | `/api/user/privacy/accept` (#138) | U |
| GET | `/api/user/event-library` | U, own only |
| PUT / DELETE | `/api/user/event-library/favorites/:id`, `/api/user/event-library/recent` (PUT adds `/:id`) | U, own only |
| GET | `/api/user/registrations` | U |
| GET | `/api/user/dashboard` (next event, seven local dates and open tasks, optional `extensions` for enabled plugins and `communityAssistant` when enabled) | U |
| POST | `/api/user/ask` with `{ scope, question }` selects current visible sources for events, week, games, rules or FAQ | U, current member |
| GET / PUT | `/api/user/dashboard/settings` (member's start page, order and visibility) | U |
| GET | `/api/user/notifications?category=&limit=&before=` (all parameters optional) | U |
| GET, PUT | `/api/user/notifications/settings` (channels, quiet hours and delivery frequency) | U |
| GET | `/api/user/notifications/:id/target` (verify the recipient and current destination) | U |
| PUT | `/api/user/notifications/read` (body `{ ids }`) or `/api/user/notifications/:id/read` | U |
| DELETE | `/api/user/notifications` (body `{ ids }`) or `/api/user/notifications/:id` | U |
| GET / PUT | `/api/user/profile` (own profile and community fields) | U |
| POST | `/api/user/profile/preview` (member view of an unsaved draft) | U |
| GET | `/api/user/profile/banners` (released banners) | U |
| GET | `/api/user/directory?q=&interest=&platform=&page=`, `/api/user/directory/:publicId` ([directory](../modules/community.md)) | U |
| GET / POST | `/api/user/contacts` | U |
| PUT | `/api/user/contacts/:id` (accept, decline, cancel, remove) | U, relationship participant |
| GET / POST | `/api/user/groups` | U |
| GET / PUT | `/api/user/groups/:id` | U, member for reading, lead for edits |
| POST | `/api/user/groups/:id/membership` | U, lead, member or invitee according to action |
| POST | `/api/user/groups/:id/events` | U, group lead |
| GET | `/api/user/search?q=` | U |
| GET | `/api/user/offline-events` returns a bounded snapshot of personal dates | U |
| GET, PUT, DELETE | `/api/user/push` checks, registers (`{ subscription }`) or revokes the current device | U |
| GET | `/api/user/push/:id` verifies the recipient, current device grant header and target | U |
| GET | `/api/user/sessions` lists only the viewer's active devices | U |
| DELETE | `/api/user/sessions/:reference` or `/api/user/sessions/others` removes another login or every other login | U |
| GET / PUT | `/api/user/settings` | U |
| GET / POST / DELETE | `/api/user/calendar` (calendar subscription: show, set up or renew, end) | U |
| DELETE | `/api/user/account` | U |

## /api/community — [Community posts](../modules/community.md#community-posts)

| Method | Path | Guard |
|---|---|---|
| GET | `/api/community?category=&q=`, `/api/community/:id` | U and current audience |
| GET / POST | `/api/community/editor` | `news.edit` |
| PUT | `/api/community/editor/:id` | `news.edit` and current version |
| POST | `/api/community/editor/discord-preview`, `/api/community/editor/:id/retry` | `news.edit` |
| POST | `/api/community/editor/:id/withdraw` | `news.edit` and current version |
| POST | `/api/community/:id/confirm`, `/api/community/:id/comments` | U, audience and current version |
| PUT | `/api/community/:id/reactions/:type` (like, thanks or celebrate) | U, audience and current version |
| DELETE | `/api/community/:id/comments/:commentId` | U, audience and author or `comments.moderate` |

## /api/site — [MiniPage](../modules/site-editor.md)

The `/api/site/editor` endpoints require an administrator or the delegated permission `site.edit`. The distinct `/api/site/design` endpoint allows `site.design` users to work with a theme and released assets without receiving editorial content. Page changes carry the current draft revision. Media have their own visibility setting.

| Method | Path | Access |
|---|---|---|
| GET | `/api/site` (public blocks of the published welcome page) | — |
| GET | `/api/site/member` (published blocks for the current member) | U |
| GET | `/api/site/watch?v=<version>` (invalidation signal only) | no private data |
| GET / PUT | `/api/site/design` (draft appearance and released assets) | `site.design` |
| GET | `/api/site/editor/live` (preview data) | Editor |
| GET / POST | `/api/site/media` (library, raw image upload) | Editor |
| GET | `/api/site/media/:id`, `/api/site/media/:id/preview` | Public if released, otherwise Editor |
| PUT / DELETE | `/api/site/media/:id` (visibility or removal) | Editor |
| GET / PUT | `/api/site/editor/draft` | Editor |
| GET / POST / DELETE | `/api/site/editor/published` | Editor |
| GET | `/api/site/editor/history`, `/api/site/editor/history/:revision` | Editor |
| POST | `/api/site/editor/history/:revision/restore` | Editor |

## /api/management — [delegated staff](../modules/routes-admin.md)

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/management/access` — permissions, areas, admin and organizer flags for the caller | At least one task or event grant |
| GET | `/api/management/tasks` — scoped tasks and counts | `canOrganize` |
| GET | `/api/management/insights?range=30\|90\|365\|all` — read-only comparison and time series | `insights.read` or admin |
| POST | `/api/management/tasks/:id` — `{ action, ids }` on pending applications only | Registration right for this event |

## /api/admin — [routes-admin](../modules/routes-admin.md) (all A)

| Method | Path |
|---|---|
| GET | `/api/admin/roles`, `/channels`, `/stats`, `/all-events`, `/import/discord-events` |
| GET, PUT, POST | `/api/admin/system/backups` reads status, updates `schedule` or creates a private copy. Mutations need the reset password. |
| POST | `/api/admin/system/backups/verify` checks `{id}` in isolation. No archive bytes are served. |
| POST, DELETE | `/api/admin/system/backups/restore` schedules a verified recovery on restart or cancels it. Both require the reset password. |
| GET | `/api/admin/system/transfer` downloads the portable settings JSON |
| POST | `/api/admin/system/transfer/preview` checks `{file}` and returns errors, locks, diff and a confirmation ticket |
| PUT | `/api/admin/system/transfer` applies `{file,ticket,password}`, 409 for a stale preview |
| GET | `/api/admin/ai/settings`, `/api/admin/ai/usage` (AI integration), `/api/admin/system/settings`, `/system/invite-url` (#138), `/system/update-status` (newest GitHub release vs. running version), `/system/service-status` (service monitor, [service-status](../concepts/service-status.md)), `/api/admin/boot-text` (`{ mode, customText }`) |
| PUT | `/api/admin/ai/settings` (behaviour settings, no password), `/api/admin/system/settings` (#138, needs `password` = admin reset password), `/api/admin/privacy` (#138, `{ markdown }`), `/api/admin/boot-text` (`{ mode, customText }`, no password) |
| GET / PUT | `/api/admin/permission-roles` reads the templates, permission keys, assignable Discord roles and versioned mappings. Write `{ version, roles }` to replace the mappings. A stale version returns 409. |
| PUT | `/api/admin/directory` (installation-wide directory switch) |
| POST | `/api/admin/system/discord-permissions` returns the bot, configured channels and active plugin checks with repair instructions. Read-only, no changes to Discord. |
| POST | `/api/admin/ai/test`, `/api/admin/ai/models` (typed, unsaved connection values; test always answers 200) |
| POST | `/api/admin/ai/proposal` with `kind` of website, news, announcement, feedback or insights returns a checked text proposal without saving or publishing |
| POST | `/api/admin/ai/event-draft` (`{ message, draft, history }` → `{ patch, reply, questions }`), `/api/admin/ai/text` (`{ kind, draft }` → `{ text }`) — editor assistant, 404 while `adminAssistant` is off, nothing saved |
| POST | `/api/admin/events`, `/events/preview` |
| POST | `/api/admin/uploads/banner` (W-12, raw image body ≤ 5 MB) |
| PUT | `/api/admin/events/:id` (series dates: optional `applyTo: 'following'`, a later `recurringUntil` extends the series, answer adds `updatedDates` and `createdDates`, W-11), `/events/:id/status`, `/events/:id/cancel` |
| POST | `/api/admin/events/:id/start`, `/events/:id/end`, `/events/:id/duplicate`, `/events/:id/generate-checkin`, `/events/:id/announce`, `/events/:id/sync-discord` |
| DELETE | `/api/admin/events/:id`, `/events/series/:seriesId` |
| PUT | `/api/admin/events/:id/organizers` |
| GET | `/api/admin/events/:id/checkin-stats`, `/events/:id/registrations`, `/events/:id/registrations/export`, `/events/:id/member-search`, `/events/:id/message-recipients` (W-09) |
| GET | `/api/admin/members`, `/members/:id` (W-15, read-only) |
| GET | `/api/admin/insights?range=30\|90\|365\|all` (W-14, read-only) |
| POST | `/api/admin/events/:id/registrations` (W-06), `/events/:id/registrations/bulk` (W-08), `/events/:id/message` (W-09) |
| PUT | `/api/admin/registrations/:id/status`, `/registrations/:id/slot`, `/registrations/:id/checkin` |
| POST | `/api/admin/polls`, `/polls/:id/close`, `/polls/:id/announce` |
| PUT | `/api/admin/polls/:id` |
| DELETE | `/api/admin/polls/:id` |
| GET / POST | `/api/admin/event-templates` (W-10, shared event templates; POST `{ name, settings }`) |
| PUT / DELETE | `/api/admin/event-templates/:id` (W-10) |
| GET / PUT | `/api/admin/bot-messages`, `/api/admin/bot/digests` |
| GET | `/api/admin/bot-messages/catalog` |
| POST | `/api/admin/bot-messages/preview` |
| GET / POST | `/api/admin/bot/digests/report/:id` |
| GET | `/api/admin/audit-log` and `/api/admin/audit-log/export` (redacted CSV), filters `q`, `action`, `actor`, `from`, `to`; JSON takes `page`, `limit` |
| GET / POST | `/api/admin/rules` — list with catalog, templates and history, or save a paused rule |
| POST | `/api/admin/rules/test` — validate and simulate `{ rule, example }`, no writes |
| PUT / DELETE | `/api/admin/rules/:id` — versioned edit or removal |
| POST | `/api/admin/rules/:id/state` — `{ version, active, confirmed }`, activation requires confirmation and refreshed Discord admin status |
| GET | `/api/admin/system/diagnostics` — last successful service checks and cached storage use |
| DELETE | `/api/admin/reset` (`targets` incl. `pluginData`; `users` wipes plugin data too) |
| GET | `/api/admin/plugins` (`{ safeMode, uploadEnabled, plugins }`, views including `sdk`, `compatibility` (`supported`, `incompatible`, `unknown`) + public `settingsValues`) |
| GET | `/api/admin/plugins/categories` (Discord category choices as `{ id, name }[]`) |
| GET | `/api/admin/plugins/actions` (enabled plugins’ action names and parameter descriptors only) |
| POST | `/api/admin/plugins/upload/check` (raw `application/octet-stream` `.dems` ≤ 5 MB, 413 above; `PLUGINS_UPLOAD=true` else 403, 409 in safe mode or when `PLUGINS_DIR` is not outside `<app>/plugins` („Der Plugin-Ordner ist falsch eingestellt.“, also for install), 429 after 10 checks per 10 min per session; writes nothing → `{ uploadId, report }`, `uploadId` only for a package without errors, `report.replaces` for an installed id, `report.diff` shows changed grants and required fields. Optional `X-Plugin-Id` selects an existing installation, `X-Plugin-File` validates the archive name) |
| POST | `/api/admin/plugins/upload/install` (`{ uploadId, password, replace, approved? }`; reset password (401) before the upload is taken, 410 expired or used, 409 already installed without `replace` or plugin on, stale review or missing newly added permission keys in the `approved` list for an update, 400 package error → `{ plugin }`; audit `PLUGIN_UPLOAD`) |
| PUT | `/api/admin/plugins/:id/enabled` (`{ enabled, trust?, password? }`; missing required settings block activation with 409, custom plugin on needs `trust` + reset password), `/plugins/:id/settings` (`{ values, password? }`; official Spielersuche can send `autoChannels: true` to populate missing channels on save, a secret needs the reset password) |
| DELETE | `/api/admin/plugins/:id/data` (only while off; `{ deleted }`) |
| DELETE | `/api/admin/plugins/:id` (`{ password }`; `PLUGINS_UPLOAD=true` else 403; custom and off only, deletes the folder, the state stays („Verwaist“) → `{ removed: true }`; audit `PLUGIN_REMOVE`) |
| GET | `/api/admin/bot/status`, `/bot/running-events` |
| GET / PUT | `/api/admin/bot/settings` |
| GET / PUT | `/api/admin/maintenance` |
| POST | `/api/admin/maintenance/panic`, `/maintenance/panic/deactivate` |

## Optional community plugins

Paths are relative to `/api/plugins`. Disabled plugins return 404. See [SDK access and retention](../concepts/plugin-sdk.md).

| Method | Path | Access |
|---|---|---|
| GET | `/challenges/goals` returns authorized totals, time window and phase | U |
| POST, PUT | `/challenges/goals` to create, `/challenges/goals/:id` to activate or pause | A |
| GET | `/event-gallery/albums` returns visible albums and the administrator queue | U |
| POST | `/event-gallery/albums/:eventId` accepts one raw image with percent-encoded `X-Media-Alt` and `X-Media-Audience` (`participants` or `members`) | Accepted participant |
| GET | `/event-gallery/images/:id` and `/event-gallery/images/:id/preview` serve private WebP files | Owner, admin or approved audience |
| PUT, DELETE | `/event-gallery/images/:id` to decide a pending submission or remove an image | A, also owner for DELETE |
| GET | `/applications/overview` returns currently open forms, own entries and assigned reviews | U |
| POST, PUT | `/applications/forms` to create, `/applications/forms/:id` with current version to revise | A |
| POST | `/applications/forms/:id/apply` with version and answers | U |
| PUT, DELETE | `/applications/entries/:id` with current revision for status transitions, DELETE only after closure | Owner or assigned reviewer |
| GET | `/game-status/status` gives configured server counts, state and timestamps | U, no selected URL |
| GET | `/streaming/status` gives approved channels, current broadcasts and own opt-ins | U |
| PUT | `/streaming/alerts` with `channelId` and `enabled` | Own opt-in only |
| GET, POST | `/support-tickets/tickets` lists authorized requests or creates one from `category`, `text`, `requestId` | U, three creations per member per hour |
| GET | `/support-tickets/tickets/:id` returns the private conversation | Creator or current support role |
| POST | `/support-tickets/tickets/:id/messages` with `text`, `requestId` and optional `internal` | Creator or current support role, notes only for the team |
| PUT | `/support-tickets/tickets/:id` with `action` | Creator or team for `close`, team only for `claim`, `release` and `reopen` |

## /api/plugins/spielesuche — official Spielersuche plugin

The board includes optional public artwork and filters, the caller's own weekly series, recent round sources and explicit creation rights. `POST /play` also handles `skipDate` and `stopSeries`. `saveProfile` can set or withdraw private play-window consent. `GET /draft/:id` returns the authorized host's own event prefill. Without event creation rights, an enabled Event einreichen plugin can preview a round via `GET /api/plugins/event-submissions/game/:id` and create one proposal using `gameRef`.

| Method | Path |
|---|---|
| GET | `/api/plugins/spielesuche/board` returns the roster (with `subtitle`, `facts`, `comment`, `vacancy`, `players[].avatar`), game templates, profile, squad members, ranking tables and open ratings (`history[].players[].vote`). Reports and bans are admin-only. |
| GET | `/api/plugins/spielesuche/members?q=…` searches member names for the squad picker and the admin member picker. It returns up to 20 results excluding the caller. |
| POST | `/api/plugins/spielesuche/play` runs member actions with ownership and moderation checks; `saveProfile` (`tags`, `showTags`, `showStats`, `color`, `watch`, `squad`) checks every part before it stores any. `/board` also returns `colors` (the ten `/spielprofil farbe` presets), `platforms` (the five gamertag fields) and for admins `bans[]`/`inbox[]` with `name` and `avatar`. |
| GET | `/api/plugins/spielesuche/statistics?days=30` (admin) |
| POST | `/api/plugins/spielesuche/ban` (admin), `/api/plugins/spielesuche/export` and `/api/plugins/spielesuche/erase` (admin with reset password) |

## Optional games and member plugins

These [SDK 1.4 plugins](../concepts/plugin-sdk.md) require login and explicit activation. Paths are relative to `/api/plugins/<id>`.

| Plugin | Member requests | Restricted writes |
|---|---|---|
| `tournaments` | `GET /` lists available sources and authorized brackets | Event registration managers create via `POST /` and submit a current revision to `PUT /:id/results` or `PUT /:id/publish`. |
| `giveaways` | `GET /`, `POST /:id/entry`, `DELETE /:id/entry` | Admin `POST /` creates a draft. `POST /:id/manage` accepts `start`, `end`, `draw` or `publish`. |
| `birthdays` | `GET /?month=…&year=…`, `PUT /`, `POST /revoke`, `DELETE /` | Each member writes only their own date and consent. The requested year selects a calendar view. |
| `community-levels` | `GET /` returns the caller's history and an optional public-to-members ranking. `PUT /visibility` changes the caller's opt-in. | Admin `PUT /settings` sets thresholds, points and ranking availability. |

## /api/plugins/custom-design — official plugin „Design anpassen“ ([plugin-sdk](../concepts/plugin-sdk.md), all A)

| Method | Path |
|---|---|
| GET | `/api/plugins/custom-design/` (`{ published, draft, defaults, warnings }`) |
| PUT | `/api/plugins/custom-design/draft` (validates source, compiles CSS, saves draft via `ctx.theme.saveDraft`; stores filter errors on `draft.error` and answers 200 `{ draft, warnings }`) |
| DELETE | `/api/plugins/custom-design/draft` (discards draft in `ctx.theme` and `designs/draft`) |
| POST | `/api/plugins/custom-design/publish` (publishes stored draft when free CSS did not change; 409 without a draft or with `draft.error`, 403 when free CSS changed) |
| POST | `/api/plugins/custom-design/publish-css` (`password: true` admin reset password; publishes stored draft including changed free CSS) |
| POST | `/api/plugins/custom-design/reset` (clears `ctx.theme` and deletes `draft` and `published`) |
