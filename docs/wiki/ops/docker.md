---
id: docker
title: Docker — image, stages, compose files
type: ops
tags: [docker, compose, container, image, healthcheck, volume, plugins]
sources: [Dockerfile, compose.yaml, compose.build.yaml, compose.dev.yaml, .dockerignore, plugins]
depends_on: [configuration]
see_also: [deployment, dev-mock-mode, write-plugin]
---
# Docker — image, stages, compose files

> TL;DR: Multi-stage `Dockerfile` on `node:24-bookworm-slim`: `runtime` (default, production: non-root `node` user that can read but not rewrite the root-owned code and official plugins, `NODE_ENV=production`, uploaded banners (`/app/data/uploads`, W-12) and custom plugins (`/app/data/plugins`) on volume `/app/data`, healthcheck `GET /healthz`) and `dev` (all deps, nodemon polling, used by `compose.dev.yaml`). `compose.yaml` runs the published image `moritakahashi/dems:${DEMS_TAG:-latest}` with an optional `.env` together with PostgreSQL and a generated database password; `compose.build.yaml` is an override that builds the `runtime` stage from the checkout (CI uses it); `compose.dev.yaml` runs the dev mock mode with the source bind-mounted.

## Dockerfile stages

| Stage | Base | Content |
|---|---|---|
| `build-base` | node:24-bookworm-slim | python3/make/g++ (fallback build of better-sqlite3), `package*.json` |
| `deps` | build-base | `npm ci --omit=dev` includes the platform-specific Sharp and libvips packages for MiniPage uploads. Keep optional dependencies enabled. |
| `dev` | build-base | `npm ci` (incl. nodemon), `COPY . .`, `NODE_ENV=development`, `CMD npx nodemon --legacy-watch dev/start.js` |
| `runtime` (last = default) | node:24-bookworm-slim | prod `node_modules` from `deps` and app files, both owned by root (no `--chown`: a process that could rewrite `/app/plugins` would turn any code execution into an official plugin that runs without confirmation; pinned by `test/composeFiles.test.js`), only `/app/data` belongs to `node`, `USER node`, `VOLUME /app/data`, `HEALTHCHECK` on `/healthz`, build args `DEMS_CHANNEL`, `DEMS_COMMIT` → env of the same name (set by the publish job; `edge` turns the update check off), `CMD node server.js` |

`runtime` must stay the LAST stage (default target); `compose.build.yaml` additionally pins `target: runtime`.

## Compose files

| File | Use | Key settings |
|---|---|---|
| `compose.yaml` | production run from the published image | `dems` uses `image: moritakahashi/dems:${DEMS_TAG:-latest}` (no build; `DEMS_TAG=beta` in `.env` for pre-releases); three services: `db-secret` (one-shot `postgres:18-alpine`: writes a random password to `db_password` in volume `dems-secrets` if missing, `chmod 0444`), `postgres` (`postgres:18-alpine`, db/user `dems`, `POSTGRES_PASSWORD_FILE`, data in volume `dems-pg` at `/var/lib/postgresql`, healthcheck `pg_isready`, **no ports**), `dems` (`env_file` `.env` with `required: false` (#138: without `.env` DEMS starts its setup wizard); a value in `.env` wins over the stored configuration; pinned `NODE_ENV=production`, `PORT=3000`, `PGHOST=postgres`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD_FILE=/run/dems-secrets/db_password`; port `${DEMS_BIND:-127.0.0.1}:${DEMS_PORT:-3000}:3000` (host-only by default so clients cannot skip the TLS proxy; `DEMS_BIND=0.0.0.0` for a proxy on another machine); volumes `dems-data` + `dems-secrets` read-only; `depends_on` postgres healthy; `init: true`; `restart: unless-stopped`) |
| `compose.build.yaml` | override: build from source | `dems`: `build: { context: ., target: runtime }`, `image: dems:local`, `pull_policy: build`; use as `docker compose -f compose.yaml -f compose.build.yaml up -d --build` |
| `compose.dev.yaml` | dev mock mode | target `dev`; optional `.env`; `127.0.0.1:${DEMS_DEV_PORT:-3000}:3000`; bind mount `.:/app` + anonymous `/app/node_modules` + volume `dems-dev-data` |

## First start without .env (#138)

`docker compose up -d` with no `.env` brings up PostgreSQL (password generated) and DEMS in setup mode. The setup PIN is in the log: `docker compose logs dems | grep Setup-PIN` (a new PIN on every start until the setup is done). Open DEMS via HTTPS (behind the TLS proxy; the production image keeps the session only over HTTPS, so plain `http://localhost:<DEMS_PORT>` shows a warning instead), enter the PIN and complete the wizard; its values live in PostgreSQL (volume `dems-pg`), so a restart or an image update keeps them. A `.env` can still set any value; it then shows as locked („aus .env“). See [security](../concepts/security.md#first-run-setup-138).

## Commands

```bash
docker compose up -d                                  # production (published image)
docker compose -f compose.dev.yaml up --build         # dev mock mode
docker compose -f compose.dev.yaml up --build -V      # after dependency changes (fresh node_modules volume)
docker compose -f compose.dev.yaml exec dems-dev npm run dev:reset
docker compose pull && docker compose up -d                              # update to the newest published image
docker compose -f compose.yaml -f compose.build.yaml up -d --build    # build from this checkout instead
```

Single container: the `runtime` image also runs without compose and PostgreSQL (`docker run -d -p 3000:3000 -v dems-data:/app/data moritakahashi/dems`). `db/config.js` then picks SQLite at `/app/data/dems.sqlite`, and the startup log tells the user to mount the volume — see [data-layer](../modules/data-layer.md).

Published image: public Docker Hub repository `moritakahashi/dems` and, with the same tags, GitHub Packages `ghcr.io/vibegenzero/dems`, pushed by the `publish` job of the CI: `edge` + `edge-<7>` (every push to `main`), the version + `sha-<7>` + `latest` (releases) or `beta` (pre-releases) when a merge to `main` bumps the version (or on a pushed git tag); edge and release builds never share a tag, because a `main` run and a tag run of one commit can run in parallel. See [ci](ci.md) and [deployment](deployment.md).

Installs built from source before: `compose.yaml` now pulls the published image and `--build` alone builds nothing; keep building with `docker compose -f compose.yaml -f compose.build.yaml up -d --build`.

CI builds both targets and starts the branch image with `compose.yaml` and `compose.build.yaml` without any `.env`. The `docker-build` job waits for the healthcheck of `dems` with PostgreSQL. A standalone container uses SQLite on its data volume by default. See [ci](ci.md).

## Custom plugins (plugin SDK)

Official plugins ship in the image (`/app/plugins`, part of `COPY . .`, owned by root and read-only for DEMS). Custom plugins live on the data volume in `/app/data/plugins/<id>/` (default of `PLUGINS_DIR`; set it in `.env` to use another folder inside the container). Unless `PLUGINS_UPLOAD=true` allows a `.dems` upload in System › Plugins, there is no upload in the browser: copy the folder in, make it readable for the user `node`, restart, then switch the plugin on in System › Plugins (trust dialog + reset password).

```bash
docker compose exec dems mkdir -p /app/data/plugins
docker compose cp ./my-plugin dems:/app/data/plugins/my-plugin
docker compose exec -u root dems chown -R node:node /app/data/plugins/my-plugin
docker compose restart dems
```

A `.dems` package from the host goes through the plugin CLI, which the image keeps (`!scripts/plugin.js` in `.dockerignore`): copy the file onto the data volume, install it as the user `node` (the default user of `exec`, so the new folder belongs to `node`), then restart and switch it on in System › Plugins. `--force` replaces an installed plugin; `plugin dev` stays refused because the container runs with `NODE_ENV=production`.

```bash
docker compose cp ./my-plugin-1.0.0.dems dems:/app/data/my-plugin-1.0.0.dems
docker compose exec dems npm run plugin -- install /app/data/my-plugin-1.0.0.dems
docker compose exec dems rm /app/data/my-plugin-1.0.0.dems
docker compose restart dems
```

A plugin that breaks the start: add `PLUGINS_SAFE_MODE=true` to `.env` and `docker compose up -d` (no plugin code runs), switch the broken plugin off in System › Plugins (in safe mode only switching off works), remove the line and `docker compose up -d` again. Read [write-plugin](../howto/write-plugin.md#7-install-operators) before installing one — custom plugins run with full access.

## .dockerignore

The build excludes `node_modules/`, `.env*` (except `.env.example`), `data/`, `*.sqlite*`, `.git/`, IDE folders, `docs/`, `scripts/`, `test/`, `landing/`, `ci/`, `.github/`, `.gitlab-ci.yml`, `*.md` and Docker files. The two exceptions under `scripts/` are the plugin CLI and `scripts/check-discord.js`. The [manual Discord check](../../releases/4.0.0-beta.2-tests.de.md#eine-echte-nachricht-prüfen) uses three dedicated test variables and sends one message only when explicitly invoked. Plugin Studio stays outside the image.

## Gotchas

- SIGTERM reaches `gracefulShutdown` because the CMD runs `node` directly (not `npm`) and compose uses `init: true`.
- The dev container runs as root (bind-mount convenience); never deploy the `dev` target.
- File watching in the dev container needs polling (`--legacy-watch`) on Windows/macOS hosts.
