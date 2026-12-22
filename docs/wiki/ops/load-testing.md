---
id: load-testing
title: Load testing — k6 scenarios against the dev mock mode
type: ops
tags: [load-test, k6, performance, stress, spike, soak, rush, capacity, volume, benchmark]
sources: [loadtest, dev/volume.js, dev/volumeData.js, dev/mockGuild.js, dev/devAuth.js, test/volume.test.js, test/loadtestRules.test.js]
depends_on: [dev-mock-mode, registration-flow]
see_also: [testing, data-layer, plugin-sdk, run-and-debug, auth-session]
---
# Load testing — k6 scenarios against the dev mock mode

> TL;DR: [k6](https://k6.io) scripts in `loadtest/` (`npm run loadtest:smoke|browse|rush|plugins|mixed`, k6 installed separately, no npm dependency) drive DEMS in dev mock mode, where `/auth/dev-login/load-<n>` (n = 1..5000) logs in generated member accounts. `npm run dev:volume` first fills the mock database with realistic history, because every query reads its whole collection. The rush scenarios end with a consistency check (`integrity_errors`: no overbooking, no member twice, no lost place). Mock mode measures the app code on SQLite without Discord. Run it on a test machine, never against a production instance.

## Quick start

```bash
# once: k6 (pick one) — Windows: winget install k6 --source winget · macOS: brew install k6 · Linux: see k6 docs
# or without installing: docker run --rm -i grafana/k6 … (see below)

npm run dev:mock                 # terminal 1: DEMS on http://localhost:3000 (rate limits are off in mock mode)
npm run dev:volume               # terminal 2: history data (200 events × 40 registrations, 1000 accounts)
npm run loadtest:smoke           # 1 user, every area once: must be green before anything else
npm run loadtest:rush            # registration rush + check-in rush + consistency check
npm run dev:reset                # afterwards: seed only again (removes volume data, load accounts, votes)
```

Options are k6 environment variables: `npm run loadtest:rush -- -e USERS=500 -e CAPACITY=120`. `BASE_URL` (default `http://localhost:3000`) points the scripts at another mock instance, for example `compose.dev.yaml` on another machine.

With Docker instead of an installed k6 (one line; works in bash and PowerShell, run from the repository root):

```bash
docker run --rm -i --add-host=host.docker.internal:host-gateway -v "$PWD/loadtest:/loadtest:ro" grafana/k6 run -e BASE_URL=http://host.docker.internal:3000 /loadtest/rush.js
```

## Scenarios (`loadtest/`)

| Script | What it simulates | Options (`-e NAME=value`) | Must hold |
|---|---|---|---|
| `smoke.js` | 1 VU: app files + boot calls, member pages, a 1-place event (second account waits, moves up as offer), plugin routes, admin pages | — | every check and request green |
| `browse.js` | members browse: list → event page (detail, participants, own registration, comments in parallel) → sometimes profile, polls, reload | `VUS` (50), `PROFILE` `load`/`stress`/`spike`/`soak`/`smoke`, `DURATION`, `THINK` (pause factor, 0 = none) | errors < 1 %, API p95 < 500 ms, files p95 < 300 ms |
| `rush.js` | announcement: all VUs log in, then register at the same millisecond for a places event and a slot event (Tank 10 %, Heiler 20 %, Schaden the rest; a role above 100 places is split into `Schaden 2`, …, at most 1000 slot places; Tank scarce, fallback Schaden); `CHURN` share unregisters (waitlist moves, offers B-15), half of them registers again; then everyone checks in with the code at once (badges hook `registration.checkedIn`) | `USERS` (200), `CAPACITY` (50; any size for the places event), `CHURN` (0.2), `CHECKIN` (`0` = off), `LEAD_SECONDS`, `DOORS_SECONDS` (20) | `integrity_errors` = 0, register p95 < 1 s |
| `plugins.js` | members load plugin client files and `/theme.css`, use „Event-Vorschläge“ (5 ideas at the same moment: at most 3 open per member) and „Event-Feedback“; one admin opens the plugin views | `VUS` (30), `DURATION` (3m) | `integrity_errors` = 0; switched-off plugins (404) are skipped |
| `mixed.js` | everything at once: browsing, register/unregister at a fixed rate on a test event, comments, poll votes, event assistant (mock AI; 404 off and 429 limit are fine), 2 admins on dashboards; long `DURATION` = soak test | `VUS` (60), `DURATION` (10m), `CAPACITY`, `REG_PER_MINUTE` (60) | `integrity_errors` = 0, API p95 < 500 ms |

Shared code: `loadtest/lib/dems.js` (login + CSRF + privacy consent, `get`/`send`/`getAll`/`sendAll` with metric names like `GET /api/events/:id`, test events as admin, load profiles), `loadtest/lib/flows.js` (rounds of browsing, registering, commenting, voting, asking, admin), `loadtest/lib/integrity.js` (consistency check), `loadtest/lib/rules.js` (pure rules without a `k6` import: rush slots, k6 durations, registration state after a lost answer, open-idea count, and the limits copied from DEMS — `LOAD_USER_MAX`, `MAX_OPEN`/`OPEN_STATUSES` of „Event-Vorschläge“). `loadtest/package.json` marks the folder as ES modules, so `test/loadtestRules.test.js` loads `rules.js` in Node and fails when a copied limit drifts from the server or plugin. In `mixed.js` a register/unregister without a 200 reads `my-registration` again, so one lost answer does not put the member out of step for the rest of the run. Scripts that create events (`smoke`, `rush`, `mixed`) delete them with their registrations and comments in `teardown`; `KEEP_EVENTS=1` keeps them for a look in the admin area.

## Load-test accounts (`dev/mockGuild.js`)

`/auth/dev-login/load-<n>` (n = 1..`LOAD_USER_MAX` = 5000, no leading zeros) starts a session like the persona login: user id `3` + n padded to 17 digits, display name „Lasttest n“, roles Mitglied + Raid-Team (so the role-only raid of the seed takes them), no admin. `findMember` knows them, so the role refresh (`createRoleRefresh`, every 5 min) keeps them logged in during a soak test. They are not on the persona page and not in the member search. VU n uses account n (+ `USER_OFFSET`): two runs at the same time need different `USER_OFFSET` ranges, else their members share sessions and registrations.

## Data volume (`npm run dev:volume`)

`db/documentStore.js` evaluates `where`/`orderBy` in JavaScript after reading the whole collection ([data-layer](../modules/data-layer.md)). Every registration, event list or participant list therefore costs time proportional to **all** stored registrations/events, not to the event at hand. The seed has 14 events and 40 registrations; a real community collects thousands over a year. `dev/volume.js` writes `buildVolumeData()` from `dev/volumeData.js` into the mock SQLite file (refuses outside mock mode and on PostgreSQL, like `dev/seed.js`; works while the server runs):

- `--events` (200): 4 of 5 archived over the last two years (full or without limit, two thirds checked in), every 5th upcoming and active with free places.
- `--per-event` (40) registrations by consecutive load accounts, `--users` (1000) profiles, `--comments` (3) per event.
- Fixed ids (`volume-event-<n>`, `volume-reg-<n>-<k>`, `volume-comment-<n>-<c>`): a second run overwrites, `npm run dev:reset` removes everything. Profiles of load accounts that already exist are kept (privacy consent and settings stored by logins stay).
- No date lies after now: history of an upcoming event is anchored at now instead of its start, registrations one minute apart in order.

Compare runs at two volumes (e.g. default and `--events 2000 --per-event 80`): if p95 grows with the volume, the in-memory filtering is the bottleneck.

## Reading the result

- k6 prints one line per metric; the `name` tag groups URLs (`http_req_duration{name:POST /api/events/:id/register}`). Thresholds marked ✗ make k6 exit with code 99.
- `integrity_errors` > 0: the log has `INTEGRITY <event>: …` lines (overbooked, member twice, place lost while others wait, event page count ≠ registrations). That is a bug in DEMS, not in the test — keep the events with `KEEP_EVENTS=1` and look at them.
- `checks` below 100 %: the failing check names say which call answered what.
- `connection reset by peer` / `broken pipe` / status 0 for part of the requests when many VUs start at once (`rush`), while DEMS logs nothing: the operating system's accept queue is full, not DEMS. macOS allows 128 waiting connections per port (`sysctl kern.ipc.somaxconn`); raise it until the next reboot with `sudo sysctl -w kern.ipc.somaxconn=1024` and restart `npm run dev:mock` (Node reads it when it starts listening; its own backlog is 511). Linux usually allows 4096 (`net.core.somaxconn`). A failed login with status 0 says so in its message. In production Traefik takes the connections, so this limit of the test machine says nothing about DEMS.
- `POST /api/events/:id/register` p95 in the seconds during a rush: registrations of one event run one after another (`withEventLock` in `utils/registrationService.js`, which is what prevents overbooking), and each reads all stored registrations. The last of N simultaneous registrations waits for the N − 1 before it; the time per registration grows with `dev:volume`.
- Watch the server meanwhile: CPU and memory of the node process (task manager, `docker stats` with `compose.dev.yaml`), the size of `data/dems.dev.sqlite`, and the terminal for `Error` lines. The mock bot logs every Discord action (`[MOCK-DISCORD]`); writing that log costs time too, so keep `DEBUG_MODE` off.
- Save results: `k6 run --summary-export loadtest/results/rush.json loadtest/rush.js` (`loadtest/results/` is git-ignored).

## What mock mode cannot show

- **PostgreSQL**: mock mode always uses SQLite (`dev/mockMode.js` blanks `DATABASE_URL`). Synchronous `better-sqlite3` and the `pg` pool behave differently under load; numbers are a lower bound for the app code, not a production benchmark.
- **Discord**: a web registration waits for `notifyRegistration` (`utils/registrationService.js`: DM, welcome, role, channel access) before it answers. The mock bot answers at once; in production every registration waits for Discord, and a rush runs into Discord's rate limits (discord.js queues), so registration response times there are longer than measured here. The live announcement refresh is debounced (2 s, [role-slots](../concepts/role-slots.md)).
- **Rate limits**: the `/api/*` limiters are skipped in mock mode (only the check-in limiter stays: 10 failed attempts per member and 15 min; the rush causes at most one per waiting member). In production 200 requests per 15 min per IP / 1000 per user apply (`RATE_LIMIT_MAX`, `RATE_LIMIT_MAX_USER`, [configuration](configuration.md)); a load test through one IP without login would only measure 429s.
- **Real AI**: the event assistant uses the provider `mock`; a real provider adds seconds per answer and costs money. `askRound` treats 429 (`memberQuestionsPerHour` 20, `dailyQuestionLimit` 500) as expected.
- **TLS and reverse proxy** (Traefik): not in the path; test the proxy separately if needed.

## Rules

- Never point the scripts at a production instance or a server whose members are real: they create and delete events, comment and vote. The login path only exists with `DEV_MOCK=true`, which refuses to start with `NODE_ENV=production` ([dev-mock-mode](../modules/dev-mock-mode.md)).
- Load generator and server on separate machines give clean numbers; on one machine k6 takes CPU from DEMS.
- Run `smoke` first after every DEMS change that touches the routes the scripts use; a red smoke test means the scripts need an update (new required field, changed answer), not that DEMS is slow.

## Isolated startup and API comparison (4.055)

Run `node loadtest/measure.cjs` with Chromium installed. Use the same current ISO timestamp in both runs. For example, the comparison below used `node loadtest/measure.cjs 2026-12-22T07:00:00Z` and then the same command with `--smoke` to invoke `npm run loadtest:smoke`. When replaying later, choose today's timestamp so upcoming fixtures are still upcoming. No target URL is accepted. Each run starts a dedicated loopback mock with a fresh temporary SQLite database, isolated uploads, the standard seed plus 200 events, 8,000 registrations, 1,000 users and 600 comments. It shuts down and discards that fixture in a finally block. The ordinary development database needs no reset.

Three Chromium contexts each loaded the member overview cold and reloaded warm. The animation, release dialog and service worker were disabled. Readiness means a visible event card. Transfer counts include same-origin network entries with a positive resource timing transfer size, including cache revalidation. API figures use nearest-rank p95 of 20 sequential requests per route, including body consumption. Login measures the mock redirect. These development snapshots include concurrent local work and are not production latency targets.

| Metric | Baseline | With visible refresh and deferred editor |
|---|---:|---:|
| Cold median ready time | 170 ms | 161 ms |
| Cold requests / bytes | 217 / 3,229,698 | 217 / 2,818,542 |
| Warm median ready time | 111 ms | 119 ms |
| Warm requests / bytes | 217 / 65,981 | 217 / 65,981 |
| Login p95 | 2.47 ms | 3.20 ms |
| Overview p95 | 9.41 ms | 9.84 ms |
| Event p95 | 6.50 ms | 8.79 ms |
| My registration p95 | 11.49 ms | 8.84 ms |
| Admin stats p95 | 7.88 ms | 11.79 ms |
| Admin insights p95 | 18.32 ms | 16.23 ms |

The expected improvement was less initial transfer and fewer repeated scans without a registration change. Cold bytes fell by 12.7%. One registration snapshot now handles primary, guest and waitlist cases. Participant lists reuse it for the bench and slots. Insights expand participants only for dates inside the two selected periods. The final smoke run passed 36/36 checks over 60 requests, zero failures or integrity errors, HTTP p95 14.1 ms. Warm time and several endpoint timings rose. Static revalidations, many native modules, role lookups and full collection reads still cost time. A 304 saves transfer but still recomputes authorized counts. Production Discord and PostgreSQL are outside this comparison.

To compare with the baseline again, run this script in a separate checkout with the previous application revision and the same fresh seed time. Revert the corresponding application changes together to restore eager editor loading and older request handling. There is no data migration or persistent cache to undo.
