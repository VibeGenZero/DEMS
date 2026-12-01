# New boot screen, brand font and info page — design

Second ticket of release 3.7.0 (branch `release/3.7.0`, first ticket was #169).
Mockups of the brainstorm live in `.superpowers/brainstorm/46938-1796123677/content/`
(git-ignored): `boot-dots-v3.html` (boot screen), `info-layout-v3.html` (info page),
`logo-font.html` (font choice).

## Intent

The owner wants DEMS to feel **calm and professional like a tool, with a little play**.
Three things work against that today:

1. The blackletter logo font (UnifrakturCook) no longer fits — the owner dislikes it.
2. The boot screen (particles, glitch shake, a loading bar with made-up status lines)
   is not annoying, but the owner wants a new one.
3. The info page replays a long entrance sequence (glow, title, badge, staggered
   cards) and keeps 30 particles floating every time it is opened. That disturbs.
   Its content also misses why people open it.

People open the info page for three things: **read what is new in DEMS**, **read the
privacy policy**, and (at the bottom) **see which of their data the server stores**.
The owner also wants it to be visible that **he is the developer**, with his GitHub
profile and the repository — but in a very subtle way.

## Goals

- **Brand font:** Space Grotesk 700 replaces UnifrakturCook everywhere `--font-logo`
  is used (boot logo, navbar `.brand-text`). Body text stays Inter.
- **Boot screen „dots come together“** (mockup `boot-dots-v3.html`, tempo 1.0):
  1. Appear: a few thousand tiny dots fade in scattered over the whole screen and
     twinkle slightly (~0.7 s).
  2. Float: each dot drifts gently around its spot for a moment.
  3. Gather: from ~0.6 s on, dots glide unhurried to their place inside the letters,
     each with its own small random delay (up to ~0.35 of the gather span) and a
     symmetric ease-in-out (cubic); the drift fades out as a dot arrives. No impact,
     no overshoot, no spring. Gather span ~1.7 s.
  4. Settle: the dot cloud cross-fades into the crisp text (~0.5 s, soft violet glow),
     then the subtitle „Dein Event-Management-System“ fades in.
  Total ~2.7 s, then the loading screen fades out as today (`finishLoading()`).
  For `DEM_SYSTEM`, dots and text of „DEM“ are violet (`--accent-light`), „_SYSTEM“
  is light (`--text-primary`); any other text is violet throughout.
- **Configurable boot text:** an admin chooses in System what the dots form:
  `DEM_SYSTEM` (default), the Discord server name, or an own text.
  This setting affects **only the boot screen**; the navbar keeps showing the server
  name as today (now in Space Grotesk).
- **Info page, layout A1 „dezent“** (mockup `info-layout-v3.html`):
  - Compact header: small „DEM_SYSTEM“ logo in Space Grotesk, the version chip
    (`#info-version`, filled from `updates.json` by `loadUpdates()`, links to `#news`;
    the hard-coded „v2.6.0“ goes), right-aligned „Dein Event-Management-System“.
  - Three tiles in a row (stacked on phones):
    - **Neuigkeiten:** version and date of the newest release and the titles of its
      news items (from `getNews()` of `core/updates.js`), button „Alle Neuigkeiten“
      → `#news`.
    - **Datenschutz:** one sentence, button „Erklärung lesen“ → `#privacy`. Shown
      only while a policy exists (same rule as today's `#info-privacy-link`,
      `pages/privacy.js`).
    - **Meine Daten:** one sentence, button „Anzeigen“ opens the stored data below
      as today (`showUserData`). Shown only to logged-in users, as today.
  - A single, subtle developer line below the tiles, grey, separated by a hairline:
    „Entwickelt von **Mori Takahashi** (aka Lyonel Berzen) · [GitHub-SVG]
    Mori-Takahashi · [GitHub-SVG] VibeGenZero/DEMS“, links to
    `https://github.com/Mori-Takahashi` and `https://github.com/VibeGenZero/DEMS`
    (new tab, `rel="noopener noreferrer"`), turning violet on hover/focus. The tech
    list „Node.js · Express · PostgreSQL · Discord.js“ sits small at its right end
    (wraps below on phones). The inline GitHub SVG of today's dev card is reused.
  - The page shows at once: no entrance timeline, no glow pulse, no particles.

## Non-goals

- No change to the separate pages `#news` and `#privacy` themselves.
- No change to what „Meine Daten“ shows.
- The boot text setting does not rename DEMS anywhere else (title, navbar, meta).
- No new boot-screen variants or per-user choice.

## Anti-goals (a failure even if it works)

- The boot screen feels busy or long: dots that bounce, spring, flicker hard or keep
  moving after the text is crisp.
- The info page animates on every visit again.
- The developer credit looks like an ad (coloured band, big buttons).
- Any user-supplied text (server name, own text) reaches the DOM as markup.

## Constraints (project rules that shape this)

- **No CDN:** Space Grotesk goes as pinned woff2 files into `public/vendor/fonts/`
  (weight 700, at least the latin and latin-ext subsets, mirrored from Google Fonts)
  with its `OFL-SpaceGrotesk.txt`, declared in `public/vendor/fonts/fonts.css`.
  UnifrakturCook (`unifrakturcook-latin.woff2`, `OFL-UnifrakturCook.txt`, its
  `@font-face`, the `index.html` comment) is removed. `test/vendorAssets.test.js`
  checks the families (`['Inter', 'UnifrakturCook']` → `['Inter', 'Space Grotesk']`).
- **Tokens only:** `--font-logo` in `public/css/tokens.css` becomes
  `'Space Grotesk', var(--font-body)`-like stack; the canvas reads colours from the
  tokens via `getComputedStyle` instead of hard-coding them.
- **CSP:** no inline styles/handlers; the canvas draws in JS, which the CSP allows.
  GSAP is already vendored (`public/vendor/gsap`) and drives the timeline.
- **Language:** all visible text German, code/comments/wiki English.
- **Admin mutations** call `addAuditLog(...)`; routes answer `{ error: '<German>' }`.
- Wiki nodes to update in the same change: `frontend-markup` (fonts, loading screen,
  info section, tokens), `frontend-app` (boot sequence, `pages/info.js`, system
  category), `data-model` (new settings doc), `api-index` / `routes-admin`
  (new endpoint), `testing` (vendor test), then `npm run wiki`.

## Decided how

- **Boot text reaches the boot screen before the gather starts.** Today
  `/api/server-info` is fetched only after the boot animation (`finishLoading()`).
  The new boot starts fetching `/api/server-info` immediately and starts the appear
  and float phases at once; the target text is needed only when the gather begins
  (~0.6 s). If the answer is not there yet, the last boot text cached in
  `localStorage` is used (try/catch, falls back to `DEM_SYSTEM`); the answer updates
  the cache for the next load. *(my call)*
- **Delivery:** `/api/server-info` gains `boot: { text }` — the resolved text the dots
  form (already `DEM_SYSTEM`, the server name or the own text), so the client does no
  resolution. *(my call)*
- **Storage:** a new settings doc (e.g. `appearance/config`:
  `{ bootText: 'dems' | 'server' | 'custom', bootCustomText, updatedAt, updatedBy }`)
  read through a small util with defaults, like `utils/botSettings.js`. *(my call)*
- **Admin UI:** a card „Boot-Screen“ in an existing System category (category
  „Server“ is the natural home) with three radio options and a text input enabled
  only for „Eigener Text“; saved without the admin reset password (cosmetic setting),
  with an audit entry. Own text: 1–24 characters after trimming, German error
  otherwise. *(my call)*
- **When it plays:** as today — at most once per 24 hours per browser (`main.js`
  skips it while `localStorage.dems_boot_ts` is younger than a day); route changes
  inside the app never show it. *(kept from the current code)*
- **Long texts** are set smaller until they fit ~86 % of the screen width (minimum
  size ~24 px), as in the mockup. *(my call)*
- **Reduced motion** (`prefers-reduced-motion: reduce`): no dots; the crisp text and
  subtitle show at once and the screen fades out after a short pause. *(my call)*
- **Performance:** dot density depends on the text bitmap (sample step ~3 px on
  desktop, larger on narrow screens or when the count would exceed ~4000); the canvas
  respects `devicePixelRatio`; the render loop runs on `gsap.ticker` and is removed
  when the loading screen is gone. The font must be loaded (`document.fonts.load`)
  before the text is sampled. *(my call)*
- **Info tiles** use the existing components (`card`, `button`, `chip` from
  `components.css`) and Bootstrap Icons (`bi-stars`, `bi-file-earmark-lock`,
  `bi-database`) — no emojis. *(my call)*

## Left to the builder

- Exact module split (e.g. a new `core/boot-dots.js` next to `core/boot.js`).
- Exact doc/collection name and route path for the setting, following existing
  patterns (`botSettings/config`, `routes/adminSystem.js`).
- Removing now-unused CSS of the old boot screen and info page (`.particle`,
  `.loading-letter`, `.loading-scanlines`, `.info-particle`, `.info-logo-glow`, …).
- Tests (TDD, `node:test`): boot text resolution and validation (util + route via
  `test/devServer.test.js` personas), `/api/server-info` carrying `boot.text`, vendor
  fonts, no leftover reference to UnifrakturCook; e2e smoke that the app still leaves
  the loading screen.
