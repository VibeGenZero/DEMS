---
id: service-status
title: Service status monitor
type: concept
tags: [status, outage, discord, oauth, bot, database, ai, banner, monitoring]
sources: [utils/serviceStatus.js, dev/simulation.js, server.js, routes/adminSystem.js, routes/auth.js, ai/client.js, public/js/core/service-status.js, public/js/admin/system-services.js, test/serviceStatus.test.js, test/serviceStatusRoutes.test.js, test/serviceStatusView.test.js]
depends_on: [server, routes-admin]
see_also: [auth-session, maintenance-mode, discord-integration, ai-integration, frontend-app]
---
# Service status monitor

> TL;DR: `utils/serviceStatus.js` watches the services DEMS depends on (Discord login, Discord API, bot, database, AI) every minute and from the results of real requests. Members see a notice on the login page and a banner when one of them has a problem; admins see state, detail and "seit …" in System › Übersicht and can check at once with „Jetzt prüfen“.

## Services

| id | Label | How it is checked |
|---|---|---|
| `discordLogin` | Discord-Login | passive: every OAuth token exchange in `routes/auth.js` reports its result; follows `discordApi` when that is down; `off` without client id/secret |
| `discordApi` | Discord-API | active: `GET https://discord.com/api/v10/gateway` (no auth, 5 s timeout): 2xx `ok` (> 2 s `degraded`), 429 `degraded`, 5xx/network/timeout `down` |
| `bot` | Discord-Bot | active: `getBotStatus().online`; `off` without bot token; `unknown` during the first minute after the start |
| `database` | Datenbank | active: one read of `maintenanceSettings/config` (5 s timeout): error `down`, > 2 s `degraded` |
| `ai` | KI-Assistent | passive: every `chat()` with the stored settings (`reportingChat` in `ai/client.js`; a connection test with unsaved values, an abort, `blocked_address` and `empty_answer` do not count); `off` while no AI is configured |

States `ok`, `degraded`, `down`, `unknown`, `off` (not configured; never shown to members). Passive failures: one → `degraded`, three within 10 minutes → `down`; a success clears them, older ones expire. The effective state is the worse of active and passive. A state change is logged once (`⚠️ Dienst … gestört` / `✅ Dienst … wieder ok`). Dev mock mode makes no network request (`discordApi` `ok`, „Mock-Modus“).

## Runtime

`createServiceMonitor({ checks, now, log, checkTimeoutMs })` (tests) and `serviceMonitor()` (the app's instance); `startServiceMonitor()` in `server.js` after the bot (every 60 s, `unref`), `serviceMonitor().stop()` in `gracefulShutdown`. `reportServiceResult(id, { ok, detail })` is the passive entry point.

Dev mock mode: every check reports ok (no network). The dev panel simulates outages: `serviceMonitor()` wraps the checks with `wrapChecks` from `dev/simulation.js`; `PUT /api/dev/services/:id` sets `degraded`/`down` (detail „Simuliert (Dev-Panel)“) or clears with `ok` and runs the checks at once ([dev-mock-mode](../modules/dev-mock-mode.md#dev-panel)).

## API

| Method | Path | Who | Answer |
|---|---|---|---|
| GET | `/api/status` | public (also in setup mode) | `{ overall, services: [{ id, label, state, message }] }`: configured services only, `message` (German) only for a problem, no internal detail |
| GET | `/api/admin/system/service-status` | admin | `{ overall, checkedAt, services: [{ id, label, state, detail, since, checkedAt, latencyMs }] }` |
| POST | `/api/admin/system/service-status/check` | admin + CSRF | runs every check now, same answer |

The OAuth callback redirects to `/?error=discord_unavailable` when Discord answers the token exchange with 5xx/429 or cannot be reached (`fetch failed`), instead of `server_error`.

## UI

- Login page: `#login-service-notice` (`.alert-warning`) above the login button when `discordLogin` or `discordApi` has a problem (the API message first: it names the cause).
- Logged in: `#service-status-banner`, fixed at the bottom edge (the maintenance banners sit below the navbar), one message per problem (the login message is left out while the Discord API is the cause); admins get a link to `#system`. „Ausblenden“ hides it for the browser session until a different set of problems appears (`sessionStorage`).
- `core/service-status.js` asks `/api/status` at boot and every 2 minutes; a failed request keeps the page as it is.
- System › Übersicht: card „Dienste“ (`#system-service-list`, `admin/system-services.js`) with a chip per service, detail, „seit …“, latency, „Zuletzt geprüft“ and „Jetzt prüfen“.
