# Service status monitor — design

## Goal

DEMS watches the services it depends on and says so when one of them has a
problem: members understand why the login or the Discord button does not work
right now, admins see which interface is down and since when.

## Services

| id | Label (UI) | How it is checked |
|---|---|---|
| `discordLogin` | Discord-Login | passive: result of every OAuth token exchange in `routes/auth.js`; follows `discordApi` when that is down; `off` without client id/secret |
| `discordApi` | Discord-API | active: `GET https://discord.com/api/v10/gateway` (no auth, 5 s timeout) — 2xx `ok` (slow > 2 s `degraded`), 429 `degraded`, 5xx/network/timeout `down` |
| `bot` | Discord-Bot | active: `getBotStatus().online`; `off` without bot token; `unknown` during the first minute after the start (the bot is still connecting) |
| `database` | Datenbank | active: one read of `maintenanceSettings/config` (5 s timeout) — error `down`, slow > 2 s `degraded` |
| `ai` | KI-Assistent | passive: result of every chat request of the configured provider (`ai/client.js`); `off` while no AI is configured |

States: `ok`, `degraded`, `down`, `unknown`, `off` (not configured; never shown to members).
Passive failures: one failure → `degraded`, three within 10 minutes → `down`;
a success clears them; failures older than 10 minutes expire. The effective state
of a service is the worse of its active and passive state.

Dev mock mode makes no network requests: `discordApi` is `ok` with the detail
"Mock-Modus".

## Runtime

`utils/serviceStatus.js` holds one monitor (`createServiceMonitor` for tests,
`serviceMonitor()` for the app). `server.js` starts it after the bot
(`startServiceMonitor`, every 60 s, `unref`). A state change is logged once
(`⚠️ Dienst … gestört` / `✅ Dienst … wieder ok`).

## API

| Method | Path | Who | Answer |
|---|---|---|---|
| GET | `/api/status` | public (also in setup mode) | `{ overall, services: [{ id, label, state, message }] }` — only configured services, `message` only for a problem, no internal detail |
| GET | `/api/admin/system/service-status` | admin | `{ overall, checkedAt, services: [{ id, label, state, detail, since, checkedAt, latencyMs }] }` |
| POST | `/api/admin/system/service-status/check` | admin (CSRF) | runs every check now, same answer |

## UI

- Login page: `#login-service-notice` (`.alert-warning`) above the login button when
  `discordLogin` or `discordApi` has a problem.
- Logged in: `#service-status-banner` fixed at the bottom edge (the maintenance banners
  sit below the navbar, so the two never cover each other) with the member
  message of each affected service; admins get a link to System › Übersicht. It can be
  hidden for the session ("Ausblenden"); a new problem shows it again.
- OAuth callback: a network error or a 5xx/429 of Discord during the token exchange
  redirects to `/?error=discord_unavailable` ("Discord ist gerade nicht erreichbar …").
- System › Übersicht: card "Dienste" (`#system-service-list`) with a chip per service,
  detail, "seit …", and the button "Jetzt prüfen".
- The page asks `/api/status` again every 2 minutes.
