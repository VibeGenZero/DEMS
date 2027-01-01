---
id: dems-4
title: DEMS 4.0 — community features, navigation and release notes
type: overview
tags: [dems-4, release, updates, navigation, minipage, custom-design, community, upgrade]
sources: [updates.json, package.json, scripts/release.js, server.js, public/js/core/updates.js, public/js/pages/news-view.js, public/js/pages/news.js, public/js/dev/release-tile.js, public/js/core/navigation.js, public/js/core/router.js, public/js/pages/site-design.js, public/js/events/card-tilt.js, docs/releases/4.0.0-news.de.json, docs/releases/4.0.0-betrieb.de.md, docs/releases/4.0.0-abnahme.de.md, test/releaseCandidate.test.js, e2e/updates.spec.js]
part_of: [architecture]
see_also: [frontend-app, frontend-markup, site-editor, community, community-app, routes-admin, deployment, testing]
---
# DEMS 4.0

> TL;DR: Version 4.0.0-beta.2.1 updates the file matcher used by nodemon during development. The 4.0 series adds a personal dashboard, a configurable community website, delegated event management and device preferences. Start with the route table below for the feature, or follow the release entry from updates.json to the news dialog, history and release notes.

## Find a feature

| Area | Entry point | Where to follow the implementation |
|---|---|---|
| Personal start page | `#home`, `#profile` and `#inbox` | [Member routes](../modules/routes-user.md) provide the dashboard and preferences. [Frontend modules](../modules/frontend-app.md) render the next date, tasks, week and messages. |
| Events | `#events`, `#event/<id>`, `#event-library` and `#event-reports` | [Event routes](../modules/routes-events.md) enforce visibility. [Shared controls and cards](../modules/frontend-markup.md) cover list, grid, calendar and detail layouts. |
| Website | „Mehr“ → „Website“ at `#website/editor` | The [MiniPage editor](../modules/site-editor.md) separates editorial access (`site.edit`) from appearance (`site.design`). Publishing a draft and withdrawing a page require editorial access. |
| Community | `#directory`, `#groups` and `#community` | [Community](../modules/community.md) covers opt-in profiles, contacts, groups and posts. Public visitors only see the released public projection of the MiniPage. |
| Organization | `#event-management`, `#management/tasks` and `#management` | [Permissions](../concepts/auth-session.md) and [admin routes](../modules/routes-admin.md) distinguish per-event assignments, delegated capabilities and the full admin dashboard. |
| Personal devices | `#profile` | The [community app](../modules/community-app.md) handles installation, the opt-in offline schedule, browser notifications and session removal. |

## Navigation and appearance

The desktop header keeps „Start“, „Events“, „Abstimmungen“ and „Mehr“ in the main row. „Mehr“ groups authorized management, community, help and extension links. The avatar opens the profile and sign-out actions. Search and inbox remain separate. The optional sidebar and mobile menu reuse the same destinations. Resolve active parents in `core/navigation.js` and enforce permissions in the server routes.

The admin dashboard groups polls, bot tools and the activity log under „Werkzeuge“. „Betrieb“ contains maintenance, reset and emergency controls. A visible `.btn-back` marks return actions. Native summaries and `.disclosure-toggle` buttons share a chevron that follows the expanded state. In the event grid and list, the surface moves under the mouse while the link retains its position. Touch, keyboard input and reduced motion keep the surface level.

For styling issues, check „Design und Vorlagen“ → „Designquelle“ in the editor. „Automatisch“ inherits unchanged template values when a custom theme is active. „App-Design“ follows the app. „Eigenes Seitendesign“ retains the saved page choices. Older templates cannot distinguish a deliberately repeated default from an untouched one. New selections record that distinction. CSS selectors such as `.minipage` and `.minipage-title` reach the guest page, member view and editor preview. Use `/?design=standard` to inspect the standard appearance without resetting the saved design. See the [editor](../modules/site-editor.md) and [theme plugin API](../concepts/plugin-sdk.md) for publication and preview behavior.

## Follow an update

1. [updates.json](../../../updates.json) contains the runtime history. The 4.0.0-beta.2.1 entry dated 2027-01-01 links to the news page in the dev panel. The 4.0.0-beta.2 entry dated 2026-12-23 covers five fixes and has five corresponding developer shortcuts. See the [plugin and Discord checks](../../releases/4.0.0-beta.2-tests.de.md). The 4.0.0-beta.1 entry dated 2026-12-22 follows 3.10.0 and adds five German items. Three are marked as highlights. The [editorial copy](../../releases/4.0.0-news.de.json) is a test reference. Keep its item order aligned with the five developer actions in `public/js/dev/release-tile.js`.
2. `GET /api/updates` serves the file. `getNews()` loads it for the client and `normalizeReleases()` prepares the ordered list. After login, the dialog shows up to three highlights. Opening the public `#news` page shows the whole history and clears the unread indicator. Closing the dialog and reading the history use separate browser keys, `dems_last_seen_version` and `dems_news_read_version`.
3. `node scripts/release.js check 4.0.0-beta.2.1` checks the beta build against the package metadata, lockfile and history. `node scripts/release.js notes 4.0.0-beta.2.1` renders the maintenance note for GitHub. The [deployment workflow](../ops/deployment.md) publishes eligible versions after a merge to `main`. A feature-branch push only updates that branch.

For an upgrade from 3.10.0, use the [German operator guide](../../releases/4.0.0-betrieb.de.md) for backups, activation and rollback. The [acceptance report](../../releases/4.0.0-abnahme.de.md) records the browser and database checks, the 76 work items and the limits of the local setup.
