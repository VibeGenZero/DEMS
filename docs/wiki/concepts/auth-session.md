---
id: auth-session
title: Authentication, session and CSRF
type: concept
tags: [auth, session, csrf, oauth2, admin, cookies, login, permissions]
sources: [routes/auth.js, server.js, middleware/auth.js, middleware/privacy.js, utils/privacyPolicy.js, public/js/pages/privacy.js, utils/sessionStore.js, public/js/core/auth.js, public/js/core/boot.js, dev/devAuth.js, utils/requestPath.js, utils/permissions.js, utils/management.js, public/js/admin/management.js, routes/userSessions.js, public/js/pages/sessions.js, public/js/core/session.js, test/sessionRestart.test.js]
depends_on: [routes-auth, middleware]
see_also: [security, maintenance-mode, request-lifecycle]
---
# Authentication, session and CSRF

> TL;DR: Login is Discord OAuth2 only (or the persona login in dev mock mode). The result is a server-side `express-session` (stored in the database by `PersistentSessionStore`, 24 h cookie) holding `req.session.user = { id, username, displayName, avatar, roles, isAdmin, isNewUser }`. Admin = member has `DISCORD_ADMIN_ROLE_ID` or the Discord permission „Administrator“ (owner included; `isDemsAdmin` in `utils/adminAccess.js`). The login checks a one-time OAuth `state` and starts a fresh session (`startUserSession`). Mutating `/api/*` and `/auth/*` requests (logout) need the per-session CSRF token in the `X-CSRF-TOKEN` header.

## Login sequence

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as DEMS
  participant D as Discord
  B->>S: GET /auth/discord
  S-->>B: 302 discord.com/api/oauth2/authorize (state kept in session)
  B->>D: login + consent
  D-->>B: 302 BASE_URL/auth/discord/callback?code=&state=
  B->>S: GET /auth/discord/callback
  S->>D: token exchange, /users/@me, /users/@me/guilds/{guild}/member
  S->>S: state check, isAdmin, maintenance gate, saveUserProfile, startUserSession
  S-->>B: 302 /#events (or /?error=code)
  B->>S: GET /auth/me
  S-->>B: session user (isNewUser once)
```

Discord answering the token exchange with 5xx/429, or not reachable at all, redirects to `/?error=discord_unavailable` („Discord ist gerade nicht erreichbar …“) and reports the failure to the [service-status](service-status.md) monitor; a successful exchange reports success.

## Session

- Store: `PersistentSessionStore` (`utils/sessionStore.js`) in the collection `sessions` → logins survive restarts and deploys. Write-through memory cache: the database is read only for sessions this process does not know yet (after a restart). No `touch` (express-session would call it on every unchanged request = one write each), so a session expires with its cookie, 24 h after its last change. One process only: the cache is the source of truth.
- Cookie: `connect.sid`, `httpOnly`, `sameSite: 'lax'`, `maxAge` 24 h; `secure` only with `NODE_ENV=production` (also for `XSRF-TOKEN`). Production must sit behind a TLS proxy that sends `X-Forwarded-Proto: https` (`trust proxy` 1), otherwise express-session sends no cookie and the login does not stick.
- Login: `startUserSession(req, user)` (`middleware/auth.js`) regenerates the session (new id → a session id planted before the login is worthless) and mints its CSRF token at once; parallel first requests after the login would otherwise each mint their own token and all but one get 403.
- `isMember`, `isAdmin` and `roles` come from the login and are re-read from Discord at most every 5 minutes (`createRoleRefresh` in `middleware/auth.js`, registered after the static files): a revoked or new admin role (or „Administrator“ permission, `isAdministrator` of the lookup) takes effect within 5 minutes, a confirmed guild departure ends the affected login before any protected data is served. `endDepartedSession` retires the device grant and clears the previous session cookies. The former member needs a new Discord login after rejoining. A roleless member still has `isMember: true`. If Discord cannot answer (`fetchMemberRoleIds` → `null`), the session keeps its values and the check is retried a minute later; parallel requests of one user share one lookup. `session.user.rolesCheckedAt` holds the time of the last check.
- `isNewUser` is `true` only on the first `/auth/me` after the very first login → frontend shows `#firstLoginModal` (asks for `acceptInvitations`).
- Logout: `POST /auth/logout` with CSRF token destroys the session; the frontend `logout()` then loads `/`. A plain GET does not log out.

## Guards

`requireAuth` checks the session (401). `requireAdmin` additionally checks `isAdmin` (403). System settings, secrets, role management and plugins remain admin-only.

Use `requirePermission(key)` from `middleware/auth.js` on individual routes that support delegation. It requires a login (401) and the given permission (403). After `createRoleRefresh`, the guard and `GET /auth/me` both resolve permissions from the current Discord roles and the [role assignments](data-model.md) in `permissionRoles/config`. Admins have every known key. Assignments never change `isAdmin`.

The session stores no effective keys. Changing an assignment takes effect on the next check. Removing a Discord role takes effect as soon as the role refresh runs. `GET /auth/me` includes the caller's effective `permissions` array and keeps the assignment list private.

Administrators edit assignments under System › Rollen through [GET and PUT /api/admin/permission-roles](../modules/routes-admin.md). The editor previews the combined permissions of selected Discord roles. It never grants Discord membership or changes `DISCORD_ADMIN_ROLE_ID`. A stale version leaves the stored list and the local draft intact.

## Privacy consent (#138)

While a privacy policy exists (`privacyPolicy/current`, `utils/privacyPolicy.js`; written by admins on `#system` or in the setup wizard, every changed text = next version), a logged-in member whose accepted version is lower must accept it first:

- `privacyGate` (`middleware/privacy.js`, in `server.js` after the role refresh) answers every `/api/*` request with 403 `{ error: 'Bitte akzeptiere zuerst die Datenschutzerklärung.', privacyRequired: true }` — admins included — except `/api/privacy`, `/api/user/privacy/accept`, `/api/csrf-token`, `/api/server-info`, `/api/maintenance/status`, `/api/updates`. `/auth/*` is never gated. A failing lookup lets the request through.
- The current version comes from memory; the accepted one from `req.session.user.privacyAcceptedVersion`. A session without that field (every new login, sessions from before #138) reads `users/<id>.privacyAcceptedVersion` once (`null` = never accepted).
- `/auth/me` adds `privacyRequired` and `privacyVersion` (and never returns `privacyAcceptedVersion`).
- `POST /api/user/privacy/accept { version }`: only the current version (409 otherwise, also without a policy); stores `privacyAcceptedVersion` + `privacyAcceptedAt` on the user and in the session.
- SPA: `finishLoading` → `checkAuth` → `settlePrivacyConsent()` waits in `#privacyConsentModal` (static backdrop, no Escape) before maintenance check and routing; the news and first-login popups follow the consent (`showLoginPopups`), and so do the plugin clients (`loadPlugins()`; `/api/plugins` is gated too). „Ablehnen und abmelden“ calls `logout()`. `watchPrivacyAnswers()` (set up in `main.js`) wraps `window.fetch` once: a 403 with `privacyRequired` during the visit (a new version) reopens the dialog and re-runs the route after the consent.
- Discord interactions (registration button, modal, slash commands) are not gated.

## CSRF (double submit)

- The token (32 random bytes hex) is minted only by `GET /api/csrf-token` (the SPA calls it at boot) and at login (`startUserSession`). Non-static requests set the readable cookie `XSRF-TOKEN` after the membership check. Static responses leave it untouched. Requests without a session cookie create no session, so pages, assets and crawlers write nothing to the database.
- POST/PUT/DELETE/PATCH on `/api/*` and `/auth/*` must send `X-CSRF-TOKEN` (or `X-XSRF-TOKEN`) equal to the session token → else 403 "Ungültiges CSRF-Token". The check compares the lower-cased path (`isApiOrAuthPath`, `utils/requestPath.js`), so `/API/…` and `/Auth/logout` are checked too (audit 2026-11-20); the privacy gate does the same (`isApiPath`).
- `/auth/*`: only `POST /auth/logout` mutates; it is protected like `/api/*`.
- Frontend: `fetchCSRFToken()` at boot, header added manually in each `fetch`.

## Dev mock mode

`dev/devAuth.js` replaces the OAuth round trip with `/auth/dev-login/:personaId` and produces the identical session shape; see [dev-mock-mode](../modules/dev-mock-mode.md).

## Known weaknesses (audit 2026-04-22, still open)

None of the login findings. OAuth `state` (H-01), session regeneration (H-02), `secure` cookie (C-03), logout via POST (L-07) (all F-05), the MemoryStore (L-02, F-06) and the 24 h admin cache (H-03, F-15) are fixed. Details: [security](security.md).

### Delegated navigation

On confirmed access loss, the client runs the active route's cleanup before the forced reload. This stops editor timers and removes the active event draft so an unload handler cannot save privileged content again. A transient failed request leaves the editor intact.

`GET /auth/me` includes `canOrganize`, the ability to manage at least one event via an assignment or global grant. It discloses no event details. `GET /api/management/access` checks grants again, returning 403 when there are no tasks. While the app is visible a staff session rechecks its grants every 45 seconds, on returning to the document, on reconnect and on entering management. A confirmed loss of access clears the affected page and reloads the member view to dispose of plugin, editor and administrator state. Actual reads and writes have their own guards on the server. Individual event assignments are checked against the requested event, including while editing.

## Device revocation

A session is stored and cached by the hash of its cookie identifier. The visible device reference is a separate, account-bound digest of that key and cannot authenticate a request. Only the coarse device class is kept from the user agent. The store updates approximate activity at most every ten minutes without renewing the cookie. Each document's operations are serialized. A short-lived in-memory record of retired keys rejects delayed writes in the same process, and the deleted record stays absent after restart. Panic mode, reset, logout and account removal use the same path.

The profile lists only unexpired, readable sessions. The browser checks `GET /auth/session` on reconnect, tab return, cross-tab logout, restored pages, after an API refusal and once per visible minute. Its separate rate limit keeps multiple tabs from exhausting OAuth attempts. A network error or a bad password alone leaves the session intact. On confirmed loss or a different login the SPA clears device state and exits the document, including its open streams.

Device-specific push opt-in uses `withCurrent` under the session write lock. Logout, expiry and device invalidation delete the corresponding `pushDevices` record atomically with the login. The readable `dems-browser` reference only scopes local offline storage. See [community app](../modules/community-app.md).
