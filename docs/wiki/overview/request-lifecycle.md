---
id: request-lifecycle
title: Request lifecycle (middleware order)
type: overview
tags: [express, middleware, csrf, session, rate-limit, routing]
sources: [server.js, routes/pluginStatic.js, routes/plugins.js, dev/studioHost.js]
depends_on: [server]
see_also: [auth-session, security]
---
# Request lifecycle (middleware order)

> TL;DR: Every HTTP request passes `server.js` middleware in this exact order: healthz → helmet → cors → rate limits → uploaded banners → body parsers → session → CSRF validation → static files → plugin client files → role and session checks → CSRF issuance → (debug log) → routers → misc endpoints → SPA fallback. Mutating `/api/*` calls need the `X-CSRF-TOKEN` header; everything unknown returns `index.html`.

## Order (as registered in `server.js`)

| # | Middleware / route | Applies to | Notes |
|---|---|---|---|
| 0 | studio Host guard (`dev/studioHost.js`) | all, only as the plugin studio's DEMS child (`PLUGIN_STUDIO=1` in mock mode) | `Host` must be the preview origin (`BASE_URL`) or `127.0.0.1:<PORT>` / `localhost:<PORT>`, else 403 „Ungültiger Host.“; not mounted in any other mode |
| 1 | `GET /healthz` | all | before session on purpose: probes must not create sessions |
| 2 | `helmet({ contentSecurityPolicy })` | all | custom directives merged with helmet defaults (incl. `upgrade-insecure-requests`, see [known-issues](../reference/known-issues.md)) |
| 3 | `cors({ origin: BASE_URL, credentials: true })` | all | only sets headers, does not block same-origin calls |
| 4 | `apiLimiter` 200 req / 15 min | `/api/` | skipped in dev mock mode |
| 5 | `authLimiter` 30 req / 15 min | `/auth/` | counts `/auth/me` too; skipped in mock mode |
| 5b | `/uploads/banners` static (W-12) | `/uploads/banners/*` | uploaded banners; only `<uuid>.<ext>` names (png, jpg, gif, webp), everything else 404; before the body parsers and the session, so image requests create no session |
| 6 | `express.json()`, `express.urlencoded({ extended: true })` | all | default 100 KB limit |
| 7 | `req.body ??= {}` shim | all | Express 5 leaves `req.body` undefined without body |
| 8 | `express-session` (`PersistentSessionStore`, collection `sessions`) | all | cookie `httpOnly`, `sameSite: lax`, `secure` only with `NODE_ENV=production`, 24 h |
| 9 | CSRF (double submit) | all | rejects POST/PUT/DELETE/PATCH on `/api/*` and `/auth/*` without matching `X-CSRF-TOKEN` / `X-XSRF-TOKEN` header → 403 |
| 10 | `express.static('public')` | files | served before routers |
| 10b | `/plugins` (`createPluginStatic`, `routes/pluginStatic.js`) | `/plugins/<pluginId>/*` | client files of switched-on plugins (allow-list: `client.js`, `client.css`, `assets/<name>`); answers every path below `/plugins` itself (404 for anything else, other methods too); after session and CSRF, before the role refresh; creates no session (`saveUninitialized: false`) |
| 11 | `createRoleRefresh` | logged-in requests | roles and `isAdmin` re-read from Discord at most every 5 min ([auth-session](../concepts/auth-session.md)) |
| 11b | `endDepartedSession` | confirmed guild departure | Retires the session with its push grant, clears browser markers and continues anonymously. A transient lookup failure preserves the session. |
| 11c | CSRF issuance | non-static requests | Mint the token on `GET /api/csrf-token` when necessary. Only the surviving session can supply the readable `XSRF-TOKEN` cookie. |
| 12 | debug request logger | all | only with `DEBUG_MODE=true`; registered after static, so static files are not logged |
| 13 | `dev/devAuth` router | `/auth` | only when `DEV_MOCK=true` |
| 14 | routers | `/auth`, `/api/events`, `/api/polls`, `/api/site/media`, `/api/site/editor`, `/api/site`, `/api/admin`, `/api/user`, `/api/plugins` (last: client list + dispatcher for plugin routes, `routes/plugins.js`) | see [api-index](../reference/api-index.md) |
| 15 | `GET /api/csrf-token`, `/api/maintenance/status`, `/api/server-info`, `/api/updates` | — | defined in `server.js` |
| 16 | `GET /{*splat}` | everything else | SPA fallback → `public/index.html` (also for unknown `/api/...` GETs) |

## Response conventions

- Errors: `res.status(code).json({ error: '<German message>' })`. The frontend shows `error` in a toast.
- Handlers wrap their body in `try/catch` and answer 500 themselves; Express 5 would also forward rejected promises to its default handler (HTML 500).
- A missing login returns 401. Missing admin rights, delegated permissions or CSRF tokens return 403.
- `/auth/discord/callback` never returns JSON; it redirects to `/#events` or `/?error=<code>`.

## Frontend side

`public/js/core/boot.js` calls `fetchCSRFToken()` once at startup (`GET /api/csrf-token`, stored in `state.csrfToken` from `core/state.js`) and sends `headers: { 'X-CSRF-TOKEN': state.csrfToken }` on every mutating call. Session cookie travels automatically (same origin).
