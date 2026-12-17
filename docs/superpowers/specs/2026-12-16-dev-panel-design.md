# Dev panel — design

## Intent

A developer working on DEMS locally wants every debugging tool and every
feature switch on **one surface**, without clicking through admin submenus:
switch persona, jump to any section, trigger what the last release added, pick
an element and see its styles, run JavaScript in the app, call the API and see
the requests the app makes. It is a tool for developing and debugging, not a
guided test checklist and not something testers or admins see.

## Goals

- A floating button (bottom right) and the shortcut `Ctrl+Shift+D` open a large
  dialog: a grid of tiles, all visible at once (no tabs, no nested menus; the
  dialog scrolls when the window is small).
- The tile „Neu in <Version>“ makes the features of the latest release
  triggerable in mock mode. For 3.8.0 that means simulated service outages
  (the members' banner, the login notice and the admin card „Dienste“ become
  visible) and a planned maintenance a few minutes ahead.
- A code executor that runs JavaScript against the live app, while the app
  itself keeps the production CSP.
- A CSS picker that shows which tokens and components an element uses.

## Non-goals

- No panel in production, and none with `DEBUG_MODE=true` alone: the panel and
  every endpoint behind it exist **only in dev mock mode** (`DEV_MOCK=true`),
  which `dev/mockMode.js` already refuses with `NODE_ENV=production`.
- No server-side code execution.
- No automated tests of the features themselves (Playwright covers that), no
  checklist with ticks.
- No replacement of the `#debug` styleguide; the panel links to it.

## Anti-goals

- Weakening the CSP of the app page. A CSP mistake (inline style, inline
  handler, `eval`) must still fail locally the way it would in production.
- Panel code or styles shipped into the normal app bundle in a way that changes
  the app outside mock mode.

## Constraints

- CSP: `script-src 'self'` without `'unsafe-eval'`, no inline styles or
  handlers, `frame-src 'none'`. Actions only via `data-click` /
  `registerActions`; values escaped with `escapeHtml`.
- Styles only with tokens from `tokens.css`; components from `components.css`
  (dialog, card, button, chip). No emojis, Bootstrap Icons only.
- UI text in German, code and wiki in English.
- Data access only through `firebaseAdmin.js`.
- Modules ≤ ~500 lines.
- No new dependencies.

## Approaches (for the code executor)

1. **Own sub-page `/dev/console` in an iframe — chosen.** Served only in mock
   mode with its own CSP that adds `'unsafe-eval'`. The panel embeds it; code
   reaches the app through `parent`. The app page keeps the production CSP.
2. `'unsafe-eval'` for the whole app in mock mode — simpler, but local
   behaviour would differ from production and an accidental `eval` would only
   fail live.
3. Execution on the server — reaches the database, not the UI; wrong place for
   UI debugging.

The user chose 1.

## Design

### Server (mock mode only)

**Flag.** `/api/server-info` adds `devMock: true` when `IS_MOCK_MODE`
(absent otherwise). The frontend loads the panel only on that flag.

**Service simulation.** New module `dev/simulation.js` holds an in-memory map
`serviceId → 'degraded' | 'down'` (missing = no simulation). `appChecks` in
`utils/serviceStatus.js` consults it in mock mode by wrapping the checks of
`appChecks` (all five services have an active check there, so no passive
`report()` calls are needed). Detail text:
„Simuliert (Dev-Panel)“. After every change the route calls `runChecks()` so
the change is visible at once. Simulations live until server restart or until
cleared.

**Dev router** `dev/devRoutes.js`, mounted in `server.js` at `/api/dev` only
when `IS_MOCK_MODE` (outside mock mode the path is the normal 404). Every
route `requireAuth` (any persona; it is mock mode), own `try/catch`, German
`{ error }`; mutations go through the existing CSRF check.

| Method | Path | Does |
|---|---|---|
| GET | `/api/dev/state` | simulated services, admin snapshot of the monitor, current maintenance settings, latest release from `updates.json` |
| PUT | `/api/dev/services/:id` | body `{ state: 'ok' \| 'degraded' \| 'down' }`; unknown id → 400 |
| POST | `/api/dev/services/check` | `runChecks()` |
| POST | `/api/dev/maintenance` | body `{ startInMinutes, durationMinutes }` → sets planned maintenance in `maintenanceSettings/config` (UTC ISO dates, default text empty so the fallback text shows) |
| DELETE | `/api/dev/maintenance` | switches planned maintenance off |
| POST | `/api/dev/reset` | `resetAndSeed()` from `dev/seed.js`; answers the counts |

These routes write an audit log entry only where the admin routes would
(maintenance) — the builder may skip it, it is mock data.

**Console page.** `dev/console/` (`index.html`, `console.js`, `console.css`)
served at `/dev/console/` only in mock mode. The route sets its own
`Content-Security-Policy` header replacing helmet's: same directives plus
`script-src 'self' 'unsafe-eval'`. The app page's CSP changes in mock mode
only in `frame-src`: `'self'` instead of `'none'`, so the panel can embed the
console. This is the one accepted difference from production and is noted in
`docs/wiki/concepts/security.md`.

### Frontend

**Bridge.** In mock mode the panel module sets `window.dems = { state,
showToast, api, navigate, $, $$ }` (`api` = fetch wrapper with CSRF header and
JSON). The console page uses `parent.dems`.

**Modules** (new, under `public/js/dev/`, loaded with a dynamic `import()` from
`core/boot.js` only when `devMock` is true, so nothing runs outside mock mode):

- `panel.js` — floating button, shortcut, dialog shell, tile grid, bridge.
- `panel-tiles.js` — persona, jump, tools, state tiles.
- `release-tile.js` — „Neu in <Version>“ and the per-version action registry.
- `css-picker.js` — picker overlay and inspector.
- `api-tile.js` — API tester and request log (fetch wrapper).

Styles in `public/css/dev-panel.css`, injected as a `<link>` by `panel.js`
(only in mock mode), tokens only; the CSS tests are extended to cover the
file.

**Tiles** (one dialog, grid, every tile visible):

| Tile | Content |
|---|---|
| Persona | buttons admin / raider / member / newbie → `/auth/dev-login/<id>`; shows current user and `isAdmin` |
| Springen | one button per section (events, polls, profile, admin, members, insights, system, bot-control, info, news, privacy, debug styleguide) and the first event; „Login-Seite“ (logs out) |
| Neu in <Version> | title and news of the latest release from `updates.json`; below each news item its actions from the registry. 3.8.0: per service a three-way switch ok / gestört / ausgefallen, „Jetzt prüfen“, „Wartung in 2 Min (30 Min)“, „Wartung beenden“, „System › Übersicht öffnen“. A version without registry entries shows the news and „Keine Dev-Aktionen hinterlegt“. |
| CSS-Picker | „Element wählen“ → dialog hides, hover outlines elements, click selects (Esc cancels), dialog returns. Shows: selector path, classes (components from `components.css` marked), box size, and for colour, background, font size, spacing, radius, shadow the computed value plus the token whose resolved value matches. A field applies a style to the selected element via `element.style.setProperty` (CSSOM, allowed by the CSP); „Zurücksetzen“ undoes. |
| Code-Ausführer | the `/dev/console/` iframe: input (Enter runs, Shift+Enter new line, ↑/↓ history), output with pretty-printed results and errors, `await` allowed, helpers `dems`, `$`, `$$`. |
| API-Tester | method, path, JSON body, send (CSRF set automatically), status, time, pretty JSON answer |
| Requests | last 50 `fetch` calls of the app (method, path, status, ms), newest first, click copies them into the API tester |
| Werkzeuge | toasts (success / danger / warning / info), theme light/dark, DB reset (confirm), `VERBOSE_LOG` toggle, link to styleguide |
| Zustand | `state.currentUser` and selected `state` fields as JSON, refresh button |

### Tests (TDD)

- `test/devServer.test.js` (or a new `test/devPanel.test.js` using the same
  helpers): `devMock` flag; `/api/dev/*` requires login, CSRF on mutations;
  simulated `down` shows up in `/api/admin/system/service-status` and the
  public status; clearing restores `ok`; maintenance route sets valid UTC
  dates; `/dev/console/` CSP contains `'unsafe-eval'` and the app page's does
  not.
- A test that `/api/dev/*` and `/dev/console/` are 404 when the app is built
  without mock mode.
- `e2e/`: one smoke test — open the panel, simulate Discord-API down, the
  banner appears; run `1+1` in the console.
- CSS / icon tests pass with the new stylesheet.

### Docs

`docs/wiki/howto/run-and-debug.md` (panel section), the dev mock mode node,
`docs/wiki/concepts/service-status.md` (simulation),
`docs/wiki/concepts/security.md` (console CSP, `frame-src` in mock mode),
`docs/wiki/reference/api-index.md` (`/api/dev/*`), `frontend-app.md` (new
modules); `npm run wiki`. No `updates.json` entry: nothing changes for users.

## Left to the builder

- Exact grid layout and tile order on small windows.
- Which `state` fields the Zustand tile lists.
- Whether the request log also records the console's own calls.
- Shortcut fallback if `Ctrl+Shift+D` clashes in a browser.
