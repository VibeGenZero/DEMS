---
id: directory-map
title: Directory map and reading strategy
type: overview
tags: [files, navigation, tokens, structure]
sources: [server.js, bot.js, public/js, public/index.html, public/css/style.css, public/css/tokens.css, public/css/components.css, public/css/site.css, routes, dev, test, updates.json, docs/releases]
see_also: [architecture, dems-4]
---
# Directory map and reading strategy

> TL;DR: Where every file lives, how big it is and how to read it cheaply. Two files hold most of the tokens (`public/css/style.css`, `public/index.html`) — never read them whole; jump via the function/section maps in their wiki nodes and `grep -n`.

See the [DEMS 4.0 map](dems-4.md) for user workflows, update history and the upgrade path. File sizes below are approximate. Search by route, function or selector before opening a large source file.

## Backend

| Path | Lines | Purpose | Read strategy | Node |
|---|---|---|---|---|
| `server.js` | ~520 | Express setup, middleware chain, misc endpoints, startup/shutdown | search for the path or function | [server](../modules/server.md) |
| `bot.js` | ~120 | entry point of the discord.js bot: wires the client, exports every Discord helper used by routes, mock overlay | read whole | [bot](../modules/bot.md) |
| `bot/*.js` | ~30–480 each | the bot's area modules (commands, interactions, layout, messages, polls, threads, registration, guild, channels, scheduler, settings, …) | read the one module from the table in [bot](../modules/bot.md) whole | [bot](../modules/bot.md) |
| `firebaseAdmin.js` | ~30 | picks PostgreSQL or SQLite (`db/config.js`), re-exports the data API | read whole | [data-layer](../modules/data-layer.md) |
| `db/documentStore.js` | ~240 | Firestore-style API, filters, sorting, merge rule on a storage interface | read whole when touching queries | [data-layer](../modules/data-layer.md) |
| `db/postgresStorage.js`, `db/sqliteStorage.js`, `db/sqliteAdapter.js` | ~150, ~90, ~15 | the two storages; SQLite file of dev and tests | read the one you touch | [data-layer](../modules/data-layer.md) |
| `db/config.js`, `db/migrate.js`, `db/migrations/` | ~80, ~60 | store selection from the environment; schema migration runner and steps | read whole | [data-layer](../modules/data-layer.md) |
| `routes/auth.js` | ~230 | Discord OAuth2 login, `/auth/me`, logout | read whole | [routes-auth](../modules/routes-auth.md) |
| `routes/events.js` | ~790 | public/user event endpoints, registration, check-in, comments | grep `router.(get\|post\|put\|delete)` | [routes-events](../modules/routes-events.md) |
| `routes/admin.js` | ~2250 | admin CRUD, registrations, Discord sync, bot control, maintenance | grep `router.` then read one handler | [routes-admin](../modules/routes-admin.md) |
| `routes/user.js` | ~440 | profile, badges, settings, guest search, account deletion | read handler you need | [routes-user](../modules/routes-user.md) |
| `routes/site*.js` | — | Public and member projections, drafts, design, publication and media | choose the router by permission | [site-editor](../modules/site-editor.md) |
| `routes/management*.js`, `routes/eventManagement.js` | — | Delegated management and event-specific tasks | start with the endpoint | [api-index](../reference/api-index.md) |
| `middleware/*.js` | ~30–90 each | `auth`, `maintenance`, `validators` | read whole | [middleware](../modules/middleware.md) |
| `utils/*.js` | ~25–320 each | registration service, form fields, waitlist + audit, profiles, avatar URLs, bot permissions, CSV cells, message templates, session store, reminder rules, debug log | read whole | [utils](../modules/utils.md) |
| `plugin-sdk/*.js` | ~30–500 each | plugin SDK: manifest, discovery, state, host (lifecycle), `ctx` (context, data, discord), hooks, core hook helpers, admin views | read the one module you touch | [plugin-sdk](../concepts/plugin-sdk.md) |
| `plugins/<id>/` | ~150–270 per file | official plugins (`plugins/event-submissions/`: `plugin.json`, `server.js`, `rules.js`, `client.js`, `assets/view.js`, `client.css`) | read whole | [write-plugin](../howto/write-plugin.md) |
| `dev/*.js` | ~15–460 | dev mock mode (switch, mock guild/bot, persona login, seed) | read whole, `seedData.js` only when changing seed data | [dev-mock-mode](../modules/dev-mock-mode.md) |
| `test/*.test.js` + `test/helpers.js` | ~30–200 | `node:test` suites | read `helpers.js` first | [testing](../ops/testing.md) |
| `e2e/*.spec.js` + `e2e/helpers.js`, `playwright.config.js` | ~60–100 | Playwright browser smoke tests (`npm run test:e2e`) | read whole | [testing](../ops/testing.md) |
| `loadtest/*.js` + `loadtest/lib/*.js` | ~60–200 | k6 load-test scenarios (`npm run loadtest:*`, run by k6, not Node; only the pure `lib/rules.js` is also loaded by a Node test) | read the scenario + `lib/dems.js` | [load-testing](../ops/load-testing.md) |
| `scripts/wiki-graph.js` | ~250 | builds/validates this wiki's `graph.json` | read whole | [index](../index.md) |

## Frontend (`public/`, served statically)

| Path | Lines | Purpose | Read strategy | Node |
|---|---|---|---|---|
| `public/js/main.js` + `public/js/{core,events,polls,admin,pages}/*.js` | up to ~550 each | the SPA as ES modules, one per area | open the module from the map in [frontend-app](../modules/frontend-app.md) | [frontend-app](../modules/frontend-app.md) |
| `public/index.html` | ~3570 | all sections and modals as static markup | **grep** element id | [frontend-markup](../modules/frontend-markup.md) |
| `public/css/style.css` | ~7190 | responsive layout and per-feature blocks | **grep** section header | [frontend-markup](../modules/frontend-markup.md) |
| `public/css/tokens.css`, `public/css/components.css` | ~290, ~1870 | design tokens, buttons, disclosures and shared controls | search for a property or component | [frontend-markup](../modules/frontend-markup.md) |
| `public/css/site.css` | ~720 | MiniPage and editor layouts | search by selector | [site-editor](../modules/site-editor.md) |
| `public/vendor/` | — | pinned third-party libraries and fonts: Bootstrap, Bootstrap Icons, Font Awesome, GSAP, marked, DOMPurify, EasyMDE, Flatpickr, Inter, Space Grotesk (do not edit) | never read | [frontend-markup](../modules/frontend-markup.md) |
| `public/logo.svg` | — | favicon/logo | — | — |

## Ops, docs and other

| Path | Purpose | Node |
|---|---|---|
| `Dockerfile`, `compose.yaml`, `compose.dev.yaml`, `.dockerignore` | container build and run | [docker](../ops/docker.md) |
| `.env.example` | every supported environment variable | [configuration](../ops/configuration.md) |
| `.github/workflows/ci.yml` | GitHub Actions pipeline (tests + Docker image check) | [ci](../ops/ci.md) |
| `.gitlab-ci.yml`, `ci/runner/` | GitLab CI pipeline and the self-hosted runner setup | [ci](../ops/ci.md) |
| `docs/releases/` | German operator guide, acceptance report, editorial copy and pull request notes | [DEMS 4.0](dems-4.md) |
| `updates.json` | release notes of every version since 1.1.0 (newest first, entries may be marked `highlight`), served at `/api/updates`; popup via `core/updates.js`, page `#news` via `pages/news.js` | [server](../modules/server.md) |
| `landing/` | local landing page, git-ignored (not served by the app) | [landing-page](../modules/landing-page.md) |
| `docs/superpowers/specs`, `docs/superpowers/plans` | design specs and implementation plans | [decisions](../reference/decisions.md) |
| `docs/security/` | security audit (2026-04-22) + PoC | [security](../concepts/security.md) |
| `data/` | local SQLite files of dev mode, uploads (git-ignored) | [data-layer](../modules/data-layer.md) |
