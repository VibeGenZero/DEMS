---
id: index
title: DEMS wiki — entry point
type: overview
tags: [index, navigation, graph, rag]
sources: [scripts/wiki-graph.js, docs/wiki/graph.json, CLAUDE.md]
---
# DEMS wiki — entry point

> TL;DR: Knowledge graph of the DEMS codebase for coding agents and humans. Each page is a node with frontmatter (id, type, tags, sources, typed edges) and a one-line TL;DR; `graph.json` holds all nodes, summaries and edges for cheap retrieval. Start here, pick the smallest set of nodes for your task, then open source files at the given grep anchors.

## How to use this wiki (agents)

1. Find candidate nodes: the task table below, the file → node table, or `graph.json` — it stores one node per line, so `grep '"<tag or file>"' docs/wiki/graph.json` returns whole nodes (summary, tags, sources, neighbours).
2. Read only those nodes. Follow `depends_on` for prerequisites, `see_also` for neighbours, `used_by` (derived) to see impact.
3. Open code at the function/section names the node gives (`grep -n "function <name>" <file>`), never whole large files.
4. After changing behaviour: update the node(s), run `npm run wiki`.

## Nodes

| Type | Nodes |
|---|---|
| overview | [DEMS 4.0](overview/dems-4.md) · [architecture](overview/architecture.md) · [directory-map](overview/directory-map.md) · [request-lifecycle](overview/request-lifecycle.md) |
| module | [server](modules/server.md) · [routes-auth](modules/routes-auth.md) · [routes-events](modules/routes-events.md) · [routes-admin](modules/routes-admin.md) · [routes-user](modules/routes-user.md) · [site-editor](modules/site-editor.md) · [community](modules/community.md) · [community-app](modules/community-app.md) · [routes-polls](modules/routes-polls.md) · [bot](modules/bot.md) · [data-layer](modules/data-layer.md) · [middleware](modules/middleware.md) · [utils](modules/utils.md) · [frontend-app](modules/frontend-app.md) · [frontend-markup](modules/frontend-markup.md) · [dev-mock-mode](modules/dev-mock-mode.md) · [landing-page](modules/landing-page.md) |
| concept | [data-model](concepts/data-model.md) · [registration-flow](concepts/registration-flow.md) · [form-fields](concepts/form-fields.md) · [auth-session](concepts/auth-session.md) · [maintenance-mode](concepts/maintenance-mode.md) · [discord-integration](concepts/discord-integration.md) · [reminders-presence](concepts/reminders-presence.md) · [event-lifecycle](concepts/event-lifecycle.md) · [security](concepts/security.md) · [role-slots](concepts/role-slots.md) · [date-polls](concepts/date-polls.md) · [ai-integration](concepts/ai-integration.md) · [plugin-sdk](concepts/plugin-sdk.md) · [service-status](concepts/service-status.md) |
| ops | [configuration](ops/configuration.md) · [docker](ops/docker.md) · [deployment](ops/deployment.md) · [testing](ops/testing.md) · [load-testing](ops/load-testing.md) · [ci](ops/ci.md) |
| howto | [add-api-endpoint](howto/add-api-endpoint.md) · [add-event-field](howto/add-event-field.md) · [add-form-field-type](howto/add-form-field-type.md) · [add-bot-feature](howto/add-bot-feature.md) · [add-collection](howto/add-collection.md) · [run-and-debug](howto/run-and-debug.md) · [write-plugin](howto/write-plugin.md) · [plugin-studio](howto/plugin-studio.md) |
| reference | [api-index](reference/api-index.md) · [glossary](reference/glossary.md) · [known-issues](reference/known-issues.md) · [conventions](reference/conventions.md) · [decisions](reference/decisions.md) |

## Task → nodes

| I want to ... | Read |
|---|---|
| understand the system quickly | architecture → directory-map |
| find the 4.0 features and upgrade from 3.10.0 | [dems-4](overview/dems-4.md), deployment, testing |
| update the version, news dialog and release notes | dems-4, frontend-app, deployment, ci |
| fix MiniPage design inheritance, custom CSS or preview | site-editor, plugin-sdk, frontend-markup |
| add or change an endpoint | add-api-endpoint, api-index, the router node |
| change how registrations work | registration-flow, data-model, utils |
| role slots, line-ups, live announcements | role-slots, registration-flow, discord-integration |
| date polls, voting on dates | date-polls, routes-polls, discord-integration |
| AI: event assistant, `/ask`, editor drafts, providers | ai-integration, configuration, security |
| plugins, SDK (write, install, switch, hooks) | plugin-sdk, write-plugin, security |
| plugin studio (editor, preview, debug panel, build download, AI chat) | plugin-studio, write-plugin, ai-integration |
| add an event field | add-event-field, data-model |
| touch registration forms | form-fields, add-form-field-type |
| change Discord behaviour | bot, discord-integration, add-bot-feature |
| reminders / bot status / presence | reminders-presence |
| login, sessions, admin rights, delegated permissions | auth-session, routes-auth, middleware |
| MiniPage, page editor, media library, draft history | site-editor, frontend-app, data-model |
| member profiles, directory, articles and interactions | community, routes-user, data-model |
| personal dashboard, inbox, message deletion | routes-user, frontend-app, data-model |
| admin role matrix and templates | routes-admin, auth-session, frontend-app |
| maintenance / panic mode | maintenance-mode |
| service status, outage notice (Discord, OAuth, bot, database, AI) | service-status |
| frontend UI change | frontend-app, frontend-markup |
| colours, light/dark scheme | frontend-markup (tokens), frontend-app (`core/theme.js`) |
| database / new collection | data-layer, data-model, add-collection |
| run locally / debug | run-and-debug, dev-mock-mode |
| write tests | testing |
| load test, performance, many members at once | load-testing, dev-mock-mode, data-layer |
| configure / deploy | configuration, docker, deployment |
| CI pipeline (GitHub Actions), GitLab runner | ci, testing, docker |
| security-sensitive change | security, known-issues |
| translate a German term from a ticket | glossary |

## File → nodes

| Path | Nodes |
|---|---|
| `server.js` | server, request-lifecycle, security |
| `bot.js` | bot, discord-integration, reminders-presence, form-fields |
| `bot/*.js` | bot (module table), plus the node of the area: discord-integration, reminders-presence, form-fields |
| `firebaseAdmin.js`, `db/*.js`, `db/migrations/` | data-layer |
| `routes/auth.js` | routes-auth, auth-session |
| `routes/events.js` | routes-events, registration-flow, event-lifecycle |
| `routes/admin.js` | routes-admin, event-lifecycle, maintenance-mode |
| `routes/user.js`, `routes/notifications.js` | routes-user, api-index |
| `routes/communityApp.js`, `routes/offlineEvents.js`, `routes/webPush.js`, `utils/webPush.js`, `utils/pushTransport.js` | community-app, configuration, data-model |
| `public/manifest.webmanifest`, `public/service-worker.js`, `public/offline.*`, `public/js/core/community-app.js`, `public/js/core/offline-store.js`, `public/js/pages/browser-push.js` | community-app, frontend-app |
| `routes/siteEditor.js`, `routes/site.js`, `utils/sitePages.js` | site-editor, data-model, api-index |
| `routes/siteMedia.js`, `utils/siteMedia.js`, `utils/siteCommon.js` | site-editor, data-model, api-index |
| `public/js/pages/minipage.js`, `public/js/pages/site-editor.js`, `public/js/pages/site-media.js`, `public/js/pages/site-history.js` | site-editor, frontend-app, frontend-markup |
| `public/js/pages/home.js` | frontend-app, frontend-markup, routes-user |
| `public/js/core/mobile-navigation.js` | frontend-app, frontend-markup |
| `utils/siteBlocks.js`, `utils/siteLive.js`, `utils/siteSignals.js`, `utils/siteDesign.js`, `routes/siteDesign.js` | site-editor, data-model, api-index |
| `public/css/site.css`, `public/js/pages/site-{blocks,fields,live,design}.js` | site-editor, frontend-app, frontend-markup |
| `routes/community*.js`, `utils/community*.js`, `public/js/pages/community*.js`, `public/js/pages/directory.js` | community, data-model, api-index |
| `utils/dashboard.js` | routes-user, utils |
| `utils/inbox.js` | routes-user, utils, data-model |
| `utils/keyedLock.js` | utils |
| `routes/adminPermissionRoles.js`, `utils/permissionRoles.js`, `public/js/admin/system-roles.js` | routes-admin, auth-session, data-model, frontend-app |
| `utils/permissions.js` | auth-session, middleware, utils, data-model |
| `plugin-sdk/*.js` | plugin-sdk, write-plugin |
| `scripts/plugin.js` (plugin CLI: new, check, build, install) | write-plugin |
| `scripts/studio/*` (plugin studio: server, proxy, files, child, page), `dev/studioEvents.js`, `dev/studioHost.js`, `plugin-sdk/studio.js`, `plugin-sdk/types/` | plugin-studio, write-plugin, dev-mock-mode |
| `scripts/studio/ai/*`, `scripts/studio/public/ai*.js` (studio AI chat: settings, prompt, proposal, diff, apply/undo), `ai/providers/callSignal.js` | plugin-studio, ai-integration |
| `plugins/*` (official plugins, e.g. `plugins/event-submissions/`, `plugins/custom-design/`) | plugin-sdk, write-plugin |
| `routes/plugins.js`, `routes/pluginStatic.js`, `routes/pluginTheme.js` | plugin-sdk, server, api-index, request-lifecycle, security |
| `routes/adminPlugins.js`, `routes/pluginUploadStore.js` | plugin-sdk, routes-admin, security |
| `plugin-sdk/coreHooks.js` (hook emission from the core, `pluginOrigin` check) | event-lifecycle, routes-admin, data-model, plugin-sdk |
| `routes/calendar.js`, `utils/calendarFeed.js`, `utils/calendarFeedStore.js`, `utils/icalendar.js` | routes-user, server, data-model, security |
| `utils/serverName.js` | server |
| `utils/trustProxy.js`, `utils/ipAddress.js` | server, security, configuration |
| `utils/requestPath.js` | server, auth-session, security |
| `utils/eventComments.js` | routes-admin, routes-events, data-model, security |
| `routes/polls.js` | routes-polls, date-polls |
| `middleware/*.js` | middleware, maintenance-mode, auth-session |
| `utils/registrationService.js` | registration-flow, role-slots, utils |
| `utils/registrationStatus.js` | registration-flow, routes-admin, utils |
| `utils/approvalRequests.js` | discord-integration, utils |
| `utils/checkin.js` | event-lifecycle, discord-integration, routes-events, utils |
| `utils/eventCleanup.js` | event-lifecycle, discord-integration, reminders-presence, utils |
| `utils/waitlistOffers.js` | registration-flow, discord-integration, reminders-presence, routes-events, utils |
| `utils/tentativeRegistration.js` | registration-flow, routes-events, utils |
| `bot/tentative.js` | bot, discord-integration, registration-flow |
| `utils/adminActions.js` | routes-admin, event-lifecycle, date-polls, discord-integration, utils |
| `utils/localDateTime.js` | discord-integration, utils |
| `utils/systemConfig.js` | configuration, utils, data-model |
| `utils/setupState.js`, `routes/setup.js` | security, api-index, configuration |
| `routes/adminSystem.js`, `routes/adminAi.js`, `routes/aiConnection.js`, `utils/systemValues.js` | routes-admin, configuration, ai-integration |
| `ai/*.js`, `ai/providers/*.js` | ai-integration |
| `ai/addressGuard.js` | ai-integration, security |
| `routes/eventAsk.js` | ai-integration, routes-events, api-index |
| `utils/askRefresh.js` | utils, routes-admin, bot |
| `middleware/privacy.js`, `utils/privacyPolicy.js`, `public/js/pages/privacy.js` | auth-session, data-model |
| `utils/bootText.js` | data-model, routes-admin |
| `utils/timezone.js` | configuration, utils |
| `utils/discordFetch.js` | routes-auth, utils |
| `utils/participations.js` | utils, registration-flow, data-model |
| `utils/adminAccess.js` | auth-session, routes-auth, middleware, discord-integration, utils |
| `utils/threadSync.js` | discord-integration, routes-events, utils |
| `utils/slotService.js`, `utils/capacity.js`, `utils/eventLock.js`, `utils/announcementRefresh.js` | role-slots, utils |
| `utils/pollService.js`, `utils/pollStore.js` | date-polls, utils |
| `utils/formFields.js` | form-fields, utils |
| `utils/eventUrl.js` | utils, discord-integration |
| `utils/eventChangeNotice.js` | utils, event-lifecycle, discord-integration |
| `utils/notificationPrefs.js` | utils, routes-user, discord-integration |
| `utils/memberOverview.js` | utils, routes-admin |
| `utils/insights.js` | utils, routes-admin |
| `utils/participantMessage.js` | utils, routes-admin, discord-integration |
| `utils/bannerStore.js` | utils, routes-admin, data-model, security, bot |
| `utils/bulkRegistrations.js` | utils, routes-admin, registration-flow |
| `utils/eventSeries.js` | utils, routes-admin, event-lifecycle |
| `utils/eventTemplates.js` | utils, routes-admin, data-model |
| `utils/botSettings.js` | utils, reminders-presence, discord-integration |
| `utils/eventUtils.js`, `utils/eventListing.js`, `utils/profileEvents.js`, `utils/userProfile.js`, `utils/avatar.js`, `utils/botPermissions.js`, `utils/csv.js`, `utils/template.js`, `utils/sessionStore.js`, `utils/debugLog.js` | utils |
| `utils/reminders.js` | utils, reminders-presence |
| `utils/semver.js` | utils, deployment |
| `utils/updateCheck.js` | utils, configuration, routes-admin |
| `utils/serviceStatus.js` | service-status, utils |
| `public/js/core/service-status.js`, `public/js/admin/system-services.js` | service-status, frontend-app |
| `public/js/**`, `public/theme-boot.js`, `public/design-boot.js` | frontend-app, frontend-markup |
| `public/js/core/plugins.js` | frontend-app, plugin-sdk, write-plugin |
| `public/js/admin/system-plugins.js` | frontend-app, plugin-sdk |
| `public/js/admin/system-boot.js` | frontend-app |
| `public/js/admin/plugin-upload.js` | frontend-app, plugin-sdk |
| `public/js/pages/discord-guide.js` | frontend-app, deployment |
| `public/js/pages/profile-calendar.js` | frontend-app, routes-user |
| `public/index.html`, `public/css/tokens.css`, `public/css/components.css`, `public/css/style.css` | frontend-markup |
| `dev/*` | dev-mock-mode |
| `public/js/dev/*`, `public/css/dev-panel.css`, `dev/console/*`, `dev/devRoutes.js`, `dev/simulation.js` (dev panel) | dev-mock-mode, run-and-debug |
| `test/*` | testing |
| `e2e/*`, `playwright.config.js` | testing |
| `loadtest/*`, `dev/volume.js`, `dev/volumeData.js` | load-testing, dev-mock-mode |
| `scripts/style-snapshot.js` | testing |
| `updates.json`, `package.json`, `package-lock.json`, `scripts/release.js` | dems-4, ci, deployment |
| `public/js/core/updates.js`, `public/js/pages/news*.js`, `public/js/dev/release-tile.js` | dems-4, frontend-app, dev-mock-mode |
| `docs/releases/4.0.0-*`, `test/releaseCandidate.test.js` | dems-4, testing, deployment |
| `Dockerfile`, `compose*.yaml` | docker, deployment |
| `.github/workflows/*`, `.gitlab-ci.yml`, `ci/runner/*` | ci |
| `.env.example` | configuration |
| `SECURITY.md` | security |
| `landing/*` | landing-page |

## Graph (main edges)

```mermaid
flowchart TD
  architecture --> server & bot & dataLayer[data-layer] & frontendApp[frontend-app]
  dems4[dems-4] --> frontendApp & siteEditor[site-editor] & communityApp[community-app] & deployment
  server --> middleware & routesAuth[routes-auth] & routesEvents[routes-events] & routesAdmin[routes-admin] & routesUser[routes-user]
  routesEvents --> registrationFlow[registration-flow]
  routesAdmin --> eventLifecycle[event-lifecycle] & maintenanceMode[maintenance-mode]
  registrationFlow --> formFields[form-fields] & dataModel[data-model]
  bot --> discordIntegration[discord-integration] & remindersPresence[reminders-presence]
  dataLayer --> dataModel
  routesAuth --> authSession[auth-session]
  devMockMode[dev-mock-mode] --> bot & dataLayer & routesAuth
```

## Node format (enforced by `scripts/wiki-graph.js`)

```yaml
---
id: kebab-case-id            # must equal the file name
title: Human title
type: concept                # overview | module | concept | ops | howto | reference
tags: [a, b]                 # retrieval keywords
sources: [path/from/repo]    # files/dirs the node documents (must exist)
depends_on: [other-id]       # prerequisite knowledge  -> reverse: used_by
part_of: [other-id]          # containment             -> reverse: parts
see_also: [other-id]         # related (symmetric)
---
# Title

> TL;DR: one or two self-contained sentences (used as the node summary)
```

Rules: one topic per node; TL;DR first; code locations as file + function/section name (no line numbers); relative links between nodes; `npm run wiki` after every change (the test in `test/wiki.test.js` fails on broken edges, missing sources, broken links or a stale `graph.json`).

`graph.json` schema: `{ nodes: [{ id, title, type, path, summary, tags, sources, depends_on, used_by, part_of, parts, see_also }], edges: [{ from, to, type }] }`.
