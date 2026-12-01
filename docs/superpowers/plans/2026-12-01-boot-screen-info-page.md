# Boot screen, brand font and info page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the blackletter brand font with Space Grotesk, replace the boot animation with thousands of dots that float and gather into a configurable text, and rebuild the info page as three calm tiles plus a subtle developer line.

**Architecture:** A small settings util (`utils/bootText.js`, doc `appearance/config`) resolves the boot text; `/api/server-info` delivers it as `boot.text`, an admin card in System › Server edits it. The boot screen draws on a `<canvas>` driven by a GSAP timeline; its pure math lives in `public/js/core/boot-dots.js` so node tests can pin it. The info page drops its timeline and particles and fills three tiles from existing sources (`getNews()`, privacy state, `showUserData`).

**Tech Stack:** Node ≥ 22, Express 5, ES modules under `public/js/`, GSAP 3.12.5 (vendored), `node:test` + frontend harness `loadFrontendApp` (`test/helpers.js`), Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-01-boot-screen-info-page-design.md` (mockups: `.superpowers/brainstorm/46938-1796123677/content/boot-dots-v3.html`, `info-layout-v3.html`).

## Global Constraints

- Everything users see is German; code, comments, commits, wiki English.
- No CDN: fonts as pinned woff2 in `public/vendor/fonts/` with their OFL text.
- Colours, font sizes, spacing, radii only as tokens from `public/css/tokens.css`; no `style="…"`, no `<style>`, no inline handlers (CSP); hidden start state `.is-hidden`.
- Symbols are Bootstrap Icons (`bi-*`), never emojis; the GitHub mark is the inline SVG of today's dev card.
- Interpolated values through `escapeHtml`; boot text only ever drawn on the canvas or set via `textContent`.
- Data only through `firebaseAdmin.js`; admin routes answer `{ error: '<German>' }`, each has its own try/catch, mutations call `addAuditLog(...)`; mutating requests need `X-CSRF-TOKEN`.
- Every exported name across `public/js/**` must be unique (the harness merges all exports).
- Boot text: modes `'dems' | 'server' | 'custom'`, default `'dems'` → `DEM_SYSTEM`; own text 1–24 characters after trim.
- Boot timing at tempo 1.0: appear 0.7 s (`sine.out`), gather starts at 0.6 s and lasts 1.7 s, per-dot delay `Math.random() * 0.35`, cubic ease-in-out, settle 0.5 s (`sine.inOut`) overlapping the gather end by 0.25 s, subtitle 0.5 s overlapping by 0.3 s.
- Boot plays at most once per 24 h per browser (existing `dems_boot_ts` rule in `public/js/main.js` stays).
- Developer links: `https://github.com/Mori-Takahashi` and `https://github.com/VibeGenZero/DEMS`, `target="_blank" rel="noopener noreferrer"`.
- Wiki updated in the same commit as the behaviour, then `npm run wiki`; `npm test` must pass.

## Review Focus

- A Discord server name of up to 100 characters (or emoji / non-Latin) in mode „server“ must still fit the screen — owned by Task 4 (`clipToWidth` test).
- Markup in the server name or own text (`<b>x</b>`, `"><img …>`) must never become markup — Task 2 (stored verbatim, delivered as JSON) and Task 3 (input value escaped) tests.
- `localStorage` that throws (private mode) must not stop the boot — Task 4 (`readCachedBootText`/`writeCachedBootText` test with storage `'throws'`).
- `/api/server-info` slow, failing or answering without `boot` must still end the boot with a text — Task 4 (`chooseBootText` test) and Task 6 e2e.
- An admin saving „Eigener Text“ with an empty or 25-character text gets a German 400 and nothing changes — Task 2 tests.

---

### Task 1: Space Grotesk replaces UnifrakturCook

**Files:**
- Create: `public/vendor/fonts/space-grotesk-latin.woff2`, `public/vendor/fonts/space-grotesk-latin-ext.woff2`, `public/vendor/fonts/OFL-SpaceGrotesk.txt`
- Delete: `public/vendor/fonts/unifrakturcook-latin.woff2`, `public/vendor/fonts/OFL-UnifrakturCook.txt`
- Modify: `public/vendor/fonts/fonts.css` (header comment + `@font-face`), `public/css/tokens.css:28`, `public/index.html:15` (comment)
- Test: `test/vendorAssets.test.js:71`
- Wiki: `docs/wiki/modules/frontend-markup.md` (lines 52 and 73)

**Interfaces:**
- Produces: CSS family `'Space Grotesk'` weight 700; token `--font-logo: 'Space Grotesk', var(--font-body);` (used by `.loading-logo`, `.brand-text`, the boot canvas and the info header).

- [ ] **Step 1: Write the failing test** — in `test/vendorAssets.test.js` change the family list to `['Inter', 'Space Grotesk']` and add:

```js
test('no blackletter font is left', () => {
    const files = fs.readdirSync(path.join(VENDOR_DIR, 'fonts'));
    assert.deepEqual(files.filter(name => /unifraktur/i.test(name)), []);
    for (const file of [FONTS_CSS, path.join(PUBLIC_DIR, 'css', 'tokens.css'), path.join(PUBLIC_DIR, 'index.html')]) {
        assert.equal(/unifraktur/i.test(fs.readFileSync(file, 'utf8')), false, file);
    }
});
```

- [ ] **Step 2: Run it** — `node --test test/vendorAssets.test.js` → FAIL (`Space Grotesk` missing, UnifrakturCook found).

- [ ] **Step 3: Mirror the font** — fetch `https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@700&display=swap` with a current Chrome `User-Agent`, download the `/* latin */` and `/* latin-ext */` woff2 URLs to the two files above, copy their `unicode-range` into two `@font-face { font-family: 'Space Grotesk'; font-style: normal; font-weight: 700; font-display: swap; src: url(./space-grotesk-<subset>.woff2) format('woff2'); unicode-range: …; }` blocks; license from `https://raw.githubusercontent.com/google/fonts/main/ofl/spacegrotesk/OFL.txt`. Remove the UnifrakturCook block and files, update the header comment („Inter and Space Grotesk, mirrored from Google Fonts (2026-12-01) … OFL-Inter.txt and OFL-SpaceGrotesk.txt“), the `index.html` comment and set `--font-logo` as above.

- [ ] **Step 4: Run** — `node --test test/vendorAssets.test.js test/cssRules.test.js` → PASS.

- [ ] **Step 5: Wiki + commit** — update the two `frontend-markup.md` lines (fonts row, Type row), `npm run wiki`, then:

```bash
git add -A public/vendor/fonts public/css/tokens.css public/index.html test/vendorAssets.test.js docs/wiki
git commit -m "Replace the blackletter brand font with Space Grotesk"
```

---

### Task 2: Boot text setting — storage, admin route, server-info

**Files:**
- Create: `utils/bootText.js`, `test/bootText.test.js`
- Modify: `routes/adminSystem.js` (two routes above `module.exports`), `server.js:301-318` (`/api/server-info`)
- Test: `test/systemSettings.test.js` (own mock server, admin/member personas)
- Wiki: `docs/wiki/concepts/data-model.md` (settings table + collection count in the TL;DR), `docs/wiki/reference/api-index.md`, `docs/wiki/modules/routes-admin.md`

**Interfaces:**
- Produces (`utils/bootText.js`, CommonJS):
  - `BOOT_TEXT_DEFAULT = 'DEM_SYSTEM'`, `BOOT_TEXT_MAX_LENGTH = 24`, `BOOT_TEXT_MODES = ['dems', 'server', 'custom']`
  - `async getBootSettings() → { mode, customText }` (defaults `{ mode: 'dems', customText: '' }`, cached like `utils/privacyPolicy.js`)
  - `async saveBootSettings({ mode, customText }, by) → { mode, customText }`; throws `Object.assign(new Error(), { code: 'invalid_mode' | 'empty_text' | 'too_long' })`; stores `{ mode, customText, updatedAt, updatedBy }` in doc `appearance/config`; `customText` is trimmed and kept even when mode ≠ `custom`.
  - `resolveBootText(settings, serverName) → string` (pure): `dems` → `DEM_SYSTEM`; `server` → trimmed `serverName` or `DEM_SYSTEM` when empty; `custom` → `customText` or `DEM_SYSTEM` when empty.
  - `forgetBootSettings()` (test reset).
- Produces (HTTP): `GET /api/admin/boot-text` → `{ mode, customText }`; `PUT /api/admin/boot-text` body `{ mode, customText }` → `{ success: true, mode, customText }`, audit `UPDATE_BOOT_TEXT` with `{ mode }`; `/api/server-info` gains `boot: { text }`.

- [ ] **Step 1: Write the failing util tests** (`test/bootText.test.js`, setup like `test/privacyPolicy.test.js`):
  - `'without a stored setting the dots form DEM_SYSTEM'`: `getBootSettings()` deep-equals `{ mode: 'dems', customText: '' }`; `resolveBootText(that, 'Gilde')` = `'DEM_SYSTEM'`.
  - `'the server mode uses the Discord name, an empty one falls back'`: `resolveBootText({ mode: 'server' }, 'Nachtwache Gaming')` = `'Nachtwache Gaming'`; with `'  '` → `'DEM_SYSTEM'`.
  - `'an own text is trimmed and stored with who saved it'`: save `{ mode: 'custom', customText: '  Raid Night HQ ' }` by `'a1'` → returns `customText: 'Raid Night HQ'`; stored doc has `updatedBy: 'a1'` and a parseable `updatedAt`; `resolveBootText` → `'Raid Night HQ'`.
  - `'invalid input is refused with a code'`: mode `'x'` → `invalid_mode`; custom with `'   '` → `empty_text`; custom with `'x'.repeat(25)` → `too_long`; `'x'.repeat(24)` passes; mode `'dems'` with empty text passes.
  - `'markup stays plain text'`: save custom `'<b>x</b>'` → `resolveBootText` returns `'<b>x</b>'` unchanged.

- [ ] **Step 2: Run** — `node --test test/bootText.test.js` → FAIL (module missing).

- [ ] **Step 3: Implement `utils/bootText.js`** with the interface above (JSDoc like the neighbouring utils).

- [ ] **Step 4: Run** — `node --test test/bootText.test.js` → PASS.

- [ ] **Step 5: Write the failing route tests** in `test/systemSettings.test.js`:
  - `'admins read and save the boot text; members get 403'`: admin `GET /api/admin/boot-text` → 200 `{ mode: 'dems', customText: '' }`; member GET and PUT → 403; admin PUT `{ mode: 'custom', customText: 'Raid Night HQ' }` → 200; `GET /api/server-info` (logged out client) → `boot.text === 'Raid Night HQ'`; PUT `{ mode: 'server' }` → server-info `boot.text` equals that answer's `serverName`.
  - `'a refused boot text names the reason and changes nothing'`: PUT custom `''` → 400 `'Bitte gib einen Text für den Boot-Screen ein.'`; custom 25 chars → 400 `'Der Text für den Boot-Screen darf höchstens 24 Zeichen lang sein.'`; mode `'x'` → 400 `'Ungültige Auswahl für den Boot-Screen.'`; afterwards GET still returns the last valid setting.
  - `'saving the boot text is audited and needs the CSRF token'`: PUT without CSRF header → 403; a valid PUT leaves an `UPDATE_BOOT_TEXT` entry (read like the existing audit test in this file).

- [ ] **Step 6: Run** — `node --test test/systemSettings.test.js` → the three new tests FAIL.

- [ ] **Step 7: Implement** the two routes in `routes/adminSystem.js` (map the util's codes to the German messages above, 500 `'Die Einstellung für den Boot-Screen konnte nicht gespeichert werden.'` / `'… konnte nicht geladen werden.'`) and in `server.js` add `boot: { text: resolveBootText(await getBootSettings(), serverName) }` inside the try; the catch answers `boot: { text: 'DEM_SYSTEM' }`.

- [ ] **Step 8: Run** — `node --test test/bootText.test.js test/systemSettings.test.js test/devServer.test.js` → PASS.

- [ ] **Step 9: Wiki + commit** — data-model row `appearance/config` (+ collection count), api-index rows (A guard for the admin pair, `/api/server-info` mentions `boot.text`), routes-admin rows; `npm run wiki`;

```bash
git add utils/bootText.js test/bootText.test.js routes/adminSystem.js server.js test/systemSettings.test.js docs/wiki
git commit -m "Store a configurable boot text and deliver it with the server info"
```

---

### Task 3: Admin card „Boot-Screen“ in System › Server

**Files:**
- Create: `public/js/admin/system-boot.js`, `test/systemBootView.test.js`
- Modify: `public/index.html` (second `.glass-card.system-card` inside `#system-panel-server`, after the existing card), `public/js/admin/system.js:125-148` (`showSystemSection` loads the card with the other loaders), `public/js/main.js` (import next to `./admin/system-plugins.js`)
- Wiki: `docs/wiki/modules/frontend-app.md` (module row + System section)

**Interfaces:**
- Consumes: `GET/PUT /api/admin/boot-text` (Task 2).
- Produces: `loadBootTextCard(): Promise<void>`, actions `bootTextModeChanged` (data-change on the radios) and `saveBootText` (data-click), registered with `registerActions` in `system-boot.js`.

Markup (ids fixed for the tests): card head `<h4 class="system-card-title">Boot-Screen</h4>`, intro „Was die Punkte beim Start der Seite formen.“, radios `name="boot-text-mode"` with ids `boot-text-mode-dems` („DEM_SYSTEM“), `boot-text-mode-server` („Name des Discord-Servers“), `boot-text-mode-custom` („Eigener Text“), input `#boot-text-custom` (`maxlength="24"`, disabled unless custom), button `#boot-text-save` „Speichern“.

- [ ] **Step 1: Write the failing view tests** (`test/systemBootView.test.js`, harness like `test/systemView.test.js`, routes `/api/admin/system/settings` and `/api/admin/boot-text`):
  - `'the card shows the stored choice; the text field only for an own text'`: answer `{ mode: 'custom', customText: 'Raid' }` → after `showSystemSection('server')`, `boot-text-mode-custom.checked === true`, `boot-text-custom.value === 'Raid'`, `.disabled === false`; answer `{ mode: 'dems', customText: '' }` → input disabled.
  - `'saving sends the choice with the CSRF token and confirms it'`: select custom, type `'Raid Night HQ'`, run `saveBootText` → one request `PUT /api/admin/boot-text` with body `{ mode: 'custom', customText: 'Raid Night HQ' }` and header `X-CSRF-TOKEN`; toast `'Boot-Screen gespeichert. Er zeigt den neuen Text beim nächsten Start.'`.
  - `'a refused save shows the server message and keeps the input'`: PUT answers 400 `{ error: 'Der Text für den Boot-Screen darf höchstens 24 Zeichen lang sein.' }` → that toast; input value unchanged.
  - `'a stored text with markup stays text'`: customText `'"><b>x</b>'` → `boot-text-custom.value === '"><b>x</b>'` and no element was created from it (value set via property, not innerHTML).

- [ ] **Step 2: Run** — `node --test test/systemBootView.test.js` → FAIL.

- [ ] **Step 3: Implement** markup, `system-boot.js` (≤ ~120 lines; `showToast` types `'success'`/`'danger'`; a failed GET shows `'Die Einstellung für den Boot-Screen konnte nicht geladen werden.'` as danger toast) and the `showSystemSection` call (inside the existing `Promise.all`).

- [ ] **Step 4: Run** — `node --test test/systemBootView.test.js test/systemView.test.js test/systemNav.test.js` → PASS.

- [ ] **Step 5: Wiki + commit** — `frontend-app.md` row for `admin/system-boot.js`; `npm run wiki`;

```bash
git add public/js/admin/system-boot.js public/js/admin/system.js public/js/main.js public/index.html test/systemBootView.test.js docs/wiki
git commit -m "Let admins choose the boot screen text in System › Server"
```

---

### Task 4: Dot boot screen

**Files:**
- Create: `public/js/core/boot-dots.js`, `test/bootDots.test.js`
- Modify: `public/js/core/boot.js:16-109` (drop `createParticles`, `runBootAnimation` delegates to the dots), `public/js/main.js:79-90` (no `createParticles`), `public/index.html:53-73` (loading screen markup), `public/css/style.css` block LOADING SCREEN (remove `.loading-scanlines`, `.loading-letter`, `.loading-author`, `.loading-bar*`, `.loading-status`, `#particles`/`.particle`; add canvas + subtitle styles)
- Wiki: `docs/wiki/modules/frontend-app.md` (boot sequence + `core/boot.js`/`core/boot-dots.js` rows), `docs/wiki/modules/frontend-markup.md` (Loading screen row)

**Interfaces:**
- Consumes: `/api/server-info` `boot.text` (Task 2), `--font-logo` (Task 1).
- Produces (`public/js/core/boot-dots.js`, ES module, all exported for tests):
  - `BOOT_TEXT_FALLBACK = 'DEM_SYSTEM'`, `BOOT_TEXT_CACHE_KEY = 'dems_boot_text'`
  - `chooseBootText(answer, cached) → string` — `answer?.boot?.text` if a non-empty string, else `cached` if non-empty, else fallback.
  - `readCachedBootText() → string` / `writeCachedBootText(text) → void` — try/catch around `localStorage`, `''` on failure.
  - `fitFontSize(measure, text, maxWidth, { start = 76, min = 24, step = 2 }) → number` — largest size ≤ start (in steps) whose `measure(text, size) <= maxWidth`, never below `min`.
  - `clipToWidth(measure, text, size, maxWidth) → string` — the text itself if it fits, else the longest prefix + `'…'` that fits.
  - `sampleStep(width, inkPixels) → number` — 3 when `width >= 600`, else 4; raised until `inkPixels / step² <= 4000`.
  - `samplePoints(rgba, width, height, step, splitX) → Array<{ x, y, accent }>` — `rgba` is `ImageData.data`; every `step`-th pixel (in x and y) whose alpha byte > 128; `accent = x < splitX` (`splitX = Infinity` for texts other than `DEM_SYSTEM`).
  - `easeInOutCubic(k) → number`, `dotProgress(gather, delay, maxDelay = 0.35) → number` (clamped `(gather - delay) / (1 - maxDelay)` in [0, 1]).
  - `playBootDots({ canvas, subtitle, textPromise, reducedMotion, onDone }) → void` — builds the GSAP timeline from Global Constraints; awaits `textPromise` only when the gather starts (timeline paused at 0.6 s until it settles, at most 1.5 s, then `readCachedBootText()`/fallback); draws with `devicePixelRatio`; colours from tokens via `getComputedStyle(document.documentElement)` (`--accent-light`, `--text-primary`, `--accent-glow`); removes its `gsap.ticker` callback and calls `onDone` exactly once. With `reducedMotion` it draws the crisp text and subtitle at once and calls `onDone` after 0.6 s.

Markup: `#loading-screen` keeps its id; inside `<canvas id="boot-canvas" aria-hidden="true"></canvas>`, `<h1 class="visually-hidden" id="boot-title">DEM_SYSTEM</h1>` (set to the chosen text) and `<p class="boot-subtitle" id="boot-subtitle">Dein Event-Management-System</p>`.

- [ ] **Step 1: Write the failing tests** (`test/bootDots.test.js`, `loadFrontendApp({})`, `app.<name>`):
  - `'the server answer wins, then the cache, then DEM_SYSTEM'`: `chooseBootText({ boot: { text: 'Gilde' } }, 'Alt')` = `'Gilde'`; `(null, 'Alt')` = `'Alt'`; `({ boot: { text: '' } }, '')` = `'DEM_SYSTEM'`; `({}, undefined)` = `'DEM_SYSTEM'`.
  - `'a blocked storage never stops the boot'`: harness with `storage: 'throws'` → `readCachedBootText()` = `''`, `writeCachedBootText('x')` does not throw.
  - `'long texts get smaller but never below 24 px'`: `measure = (t, s) => t.length * s * 0.6`; `fitFontSize(measure, 'DEM_SYSTEM', 800)` = 76; `fitFontSize(measure, 'x'.repeat(40), 800)` = 32 (largest even step with 40·s·0.6 ≤ 800 → s ≤ 33.3); `fitFontSize(measure, 'x'.repeat(100), 800)` = 24.
  - `'a 100-character server name is clipped with an ellipsis'`: `clipToWidth(measure, 'x'.repeat(100), 24, 800)` ends with `'…'` and `measure(result, 24) <= 800`; `'DEM_SYSTEM'` stays unchanged.
  - `'dots stay under 4000'`: `sampleStep(1200, 10000)` = 3; `sampleStep(375, 10000)` = 4; `sampleStep(1200, 100000)` ≥ 5 and `100000 / step² <= 4000`.
  - `'points follow the ink, DEM in the accent colour'`: 4×1 alpha `[0,0,0,255, 0,0,0,255, 0,0,0,0, 0,0,0,255]` (RGBA), step 1, splitX 2 → `[{x:0,y:0,accent:true},{x:1,y:0,accent:true},{x:3,y:0,accent:false}]`.
  - `'each dot eases home without overshoot'`: `easeInOutCubic(0)` = 0, `(0.5)` = 0.5, `(1)` = 1, monotone over 0..1 in steps of 0.05, never > 1; `dotProgress(0.2, 0.35)` = 0, `dotProgress(1, 0.35)` = 1, `dotProgress(1, 0)` = 1.

- [ ] **Step 2: Run** — `node --test test/bootDots.test.js` → FAIL.

- [ ] **Step 3: Implement** `boot-dots.js` (pure helpers first, then `playBootDots`; port the render loop of `boot-dots-v3.html`: per dot `hx, hy` random home, drift `sin/cos` amplitude 6–20 px, frequency 0.4–1.0, twinkle `0.55 + 0.45·sin(2t + φ)`, radius `0.7–1.8 · (1 − 0.35·e)`, alpha `appear · (twinkle + (1−twinkle)·e) · (1 − 0.85·text)`; settle draws `DEM` in `--accent-light` and `_SYSTEM` in `--text-primary` with `shadowBlur 22·text`, other texts in `--accent-light`; `await document.fonts.load('700 76px "Space Grotesk"')` before sampling). In `boot.js`, `runBootAnimation()` starts `fetch('/api/server-info').then(r => r.json())` as `textPromise`, calls `playBootDots({ …, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches, onDone: () => gsap.to('#loading-screen', { opacity: 0, duration: 0.5, onComplete: finishLoading }) })` and writes the chosen text with `writeCachedBootText`. Replace the markup and CSS as listed.

- [ ] **Step 4: Run** — `node --test test/bootDots.test.js test/cssRules.test.js test/vendorAssets.test.js` → PASS; `npm run dev:mock`, open `http://localhost:3000` in a fresh private window: dots float, gather, text crisp, app appears; with the OS setting „Bewegung reduzieren“ the text shows at once.

- [ ] **Step 5: Wiki + commit**

```bash
git add public/js/core/boot-dots.js public/js/core/boot.js public/js/main.js public/index.html public/css/style.css test/bootDots.test.js docs/wiki
git commit -m "Gather thousands of dots into the boot text instead of the glitch intro"
```

---

### Task 5: Info page as three tiles with a subtle developer line

**Files:**
- Modify: `public/index.html` (`#info-section`, ~2805–2960: replace hero, divider and the four cards), `public/js/pages/info.js` (drop the timeline, `spawnInfoParticles`, glow; fill the news tile), `public/js/pages/privacy.js:38` (toggle the tile instead of the link), `public/css/style.css` block INFO (remove `.info-bg-particles`, `.info-particle`, `.info-logo-glow`, `.info-divider*`, `.info-dev-*`, `.info-features-*`, `.info-tech-*`; add tile grid and `.info-devline`)
- Create: `test/infoView.test.js`
- Wiki: `docs/wiki/modules/frontend-app.md` (`pages/info.js` row), `docs/wiki/modules/frontend-markup.md` (info section)

**Interfaces:**
- Consumes: `getNews()` from `core/updates.js` (`{ version, releases: [{ version, date, news: [{ title }] }] }` normalized), `showUserData()` (unchanged), `--font-logo`.
- Produces: `showInfoSection(): Promise<void>`, `renderInfoNews(release): string` (pure, escapes titles).

Markup ids (fixed for tests): `#info-version` (chip, link `#news`), `#info-news-tile` with `#info-news-meta` and `#info-news-list`, link „Alle Neuigkeiten“ `href="#news"`; `#info-privacy-tile` (starts `.is-hidden`) with link „Erklärung lesen“ `href="#privacy"`; `#info-mydata-area` tile with button `#info-show-data-btn` „Anzeigen“ (starts `.is-hidden`); `#info-user-data` below the grid; `.info-devline` with „Entwickelt von **Mori Takahashi** (aka Lyonel Berzen)“, links `#info-github-profile` and `#info-github-repo`, tech list „Node.js · Express · PostgreSQL · Discord.js“. Tile icons `bi-stars`, `bi-file-earmark-lock`, `bi-database`. Tile texts: Datenschutz „Was DEMS speichert, wofür und wie lange.“, Meine Daten „Sieh nach, welche Daten der Server über dich gespeichert hat.“

- [ ] **Step 1: Write the failing view tests** (`test/infoView.test.js`, harness with route `/api/updates` → `updates.json`-shaped answer of two releases):
  - `'the news tile lists the titles of the newest release'`: after `showInfoSection()`, `info-news-meta.textContent` = `'v3.6.0 · 28.11.2026'`, `info-news-list` contains each title of 3.6.0 and none of 3.5.0.
  - `'news titles are escaped'`: `renderInfoNews({ version: '1', date: '2026-01-01', news: [{ title: '<img src=x>' }] })` contains `'&lt;img src=x&gt;'`.
  - `'the page does not animate on open'`: after `showInfoSection()` the harness record `animations` (every gsap call as `{ method, targets }`) is empty.
  - `'my data only for logged-in members, privacy only with a policy'`: logged out → `info-mydata-area` has `is-hidden`; `state.currentUser = { id: 'u' }` → shown; privacy tile hidden until `loadPrivacyLinks()` sees a policy (route `/api/privacy` 404 vs 200).
  - `'the developer line links profile and repository in a new tab'`: from `index.html` source: `#info-github-profile` href `https://github.com/Mori-Takahashi`, `#info-github-repo` href `https://github.com/VibeGenZero/DEMS`, both `target="_blank"` and `rel="noopener noreferrer"`; no `v2.6.0` left in the info section.

- [ ] **Step 2: Run** — `node --test test/infoView.test.js` → FAIL.

- [ ] **Step 3: Implement** markup, CSS (tokens only, grid `repeat(3, 1fr)` → one column below the `md` breakpoint), `info.js` and the privacy toggle.

- [ ] **Step 4: Run** — `node --test test/infoView.test.js test/navLinks.test.js test/privacyView.test.js test/cssRules.test.js` → PASS; check `#info` in `npm run dev:mock` at desktop and phone width.

- [ ] **Step 5: Wiki + commit**

```bash
git add public/index.html public/js/pages/info.js public/js/pages/privacy.js public/css/style.css test/infoView.test.js docs/wiki
git commit -m "Rebuild the info page as news, privacy and data tiles without the intro animation"
```

---

### Task 6: Boot e2e smoke, release 3.7.0

**Files:**
- Create: `e2e/boot.spec.js`
- Modify: `package.json`/`package-lock.json` (version), `updates.json` (release 3.7.0 entry, German), `docs/wiki/ops/testing.md` (new suites)

**Interfaces:**
- Consumes: everything above; e2e helpers `watchErrors`, `loginAs` from `e2e/helpers.js`.

- [ ] **Step 1: Write the e2e tests** (`e2e/boot.spec.js`, no `dems_boot_ts` in storage):
  - `'the boot dots end in the app without errors'`: `page.goto('/')` → `#loading-screen` hidden within 6 s, `#app` visible, `#boot-title` text `DEM_SYSTEM`, `watchErrors` empty.
  - `'a failing server info still ends the boot'`: `page.route('**/api/server-info', r => r.abort())` → loading screen hidden within 6 s.
  - `'reduced motion shows the text at once'`: `page.emulateMedia({ reducedMotion: 'reduce' })` → loading screen hidden within 2 s.

- [ ] **Step 2: Run** — `npm run test:e2e -- e2e/boot.spec.js` → PASS (fix the implementation, not the test, if not).

- [ ] **Step 3: Release entry** — `npm version 3.7.0 --no-git-tag-version`; prepend to `updates.json` (`"version": "3.7.0"`) a release dated the merge day with three German news items in the style of the existing entries: „Neuer Startbildschirm“ (highlight; dots form the text, configurable in System › Server), „Aufgeräumte Info-Seite“ (news, Datenschutz, Meine Daten at a glance, no more intro animation), „Diskussionen schließen nach dem Event“ (#169: thread locked and archived, comments closed; bot needs „Threads verwalten“).

- [ ] **Step 4: Full verification** — `npm test` → 0 fail except the known `test/adminPluginsRouter.test.js` „custom plugin folder inside the official one“ failure that also fails on `main`; `npm run test:e2e` → PASS; `npm run wiki` leaves no diff.

- [ ] **Step 5: Commit**

```bash
git add e2e/boot.spec.js package.json package-lock.json updates.json docs/wiki
git commit -m "Release 3.7.0 with the dot boot screen, the new info page and closing threads"
```
