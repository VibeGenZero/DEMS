# DEMS plugin SDK — guide

Use only the typed ctx and ui APIs. No DEMS imports, database, Discord client or direct API requests.

Browser files are client.js, auto-loaded client.css and assets/* (e.g. `./assets/view.js`). Server `require` only Node built-ins and own files.

## plugin.json

```json
{ "id": "my-plugin", "name": "Mein Plugin", "version": "1.0.0", "sdk": 1.4,
  "description": "Kurz, was es tut.", "author": "Name", "server": "server.js", "client": "client.js",
  "permissions": ["events:read"],
  "settings": [{ "key": "notifyChannel", "type": "channel", "label": "Kanal für Hinweise" }] }
```

- `id` `^[a-z][a-z0-9-]{2,31}$`. Use numeric `sdk` 1.4 for new plugins.
- `name` required ≤40 chars, `description` ≤200, `author` ≤60. No colon in filenames.
- `settings[]` takes `{ key, type, label, group?, help?, required?, options? }`. Unique key `^[a-zA-Z][a-zA-Z0-9]{0,31}$`, German group ≤60 chars. Types: text, textarea, number, boolean, select (options of strings or `{ value, label }`), channel, category (1.3), role, secret. Fill required settings before activation.

## Permissions

| Permission | Needed for |
|---|---|
| `events:read` | `ctx.events.get`, `ctx.events.list`, every `event.*` hook |
| `events:draft` | `ui.openEventEditor` |
| `members:read` | `ctx.members.get`, `ctx.members.search` |
| `contacts:read` | `ctx.members.contacts(userId)` for confirmed contacts (1.4) |
| `games:draft` | Official only (1.4), `ctx.events.fromGame(user.id, ref)` for the host's own game |
| `events:teams` | Official tournaments only, `ctx.events.teams(user, eventId?)` |
| `game-status:read` | Official game-status only. `ctx.sources.gameStatus()` needs `network` and uses configured servers. `publicGameStatus()` also needs `site:publish`. |
| `discord:support` | Official support-tickets only. Private actions, current role checks, neutral channel buttons. |
| `streams:read` | Official streaming only. `ctx.sources.streams()` needs `network` and reads approved Twitch channels. |
| `clock:tick` | `clock.tick` receives `{ at }` on startup and every 5 min |
| `registrations:read` | `ctx.registrations.list`, `registration.*` hooks |
| `discord:dm` | `ctx.discord.sendDM` |
| `discord:channel` | `ctx.discord.sendChannelMessage` |
| `discord:groups` | Official only (1.2). |
| `discord:roles` | `ctx.discord.listRoles`, `addRole`, `removeRole` (sdk 1.1) |
| `ui:extend` | `ctx.surfaces.dashboard`, `profile`, `navigation` |
| `site:publish` | `ctx.surfaces.site` (static public content) |
| `notifications:send` | `ctx.notifications.send` (DM also needs discord:dm). Target `profile` or `plugin` with registered navigation. |
| `actions:register` | `ctx.actions.register` |
| `media:read` | `ctx.media.list` (public banners and gallery images only) |
| `media:upload` | Official `event-gallery` only (1.4). `ctx.media.prepare` and guarded WebP routes. |
| `roles:read` | `ctx.discord.roleOptions()`, read only |
| `forms:validate` | `ctx.forms.validate(fields, answers?)` |
| `theme` | `ctx.theme.*`, `ui.theme.*` |
| `network` | server code using `fetch`, `WebSocket` or `http`/`https`/`http2`/`net`/`dgram`/`tls` |

Other SDK methods need no grant. Missing permissions throw (network checked statically). The scanner follows literal `ctx` and `ui`. Avoid aliases, destructuring or dynamic keys.

## Server: register(ctx)

`register` may be async and must finish within 5 s. Routes, hooks and profile badges can be added only while it runs.

### Routes

```js
ctx.routes.get('/items', { access: 'member' }, async ({ user, params, query, body }) => {
    return ctx.data.where('items', 'userId', '==', user.id);
});
```

- One get/post/put/delete per Express path (`/items/:id`, no * ? #). Register static paths first.
- Require `access` of `member` (check `doc.userId === user.id`) or `admin`. For admin reset password use `password: true` on both route and client request.
- Return JSON in 30 s. `undefined` becomes `{ success: true }`. Refuse via `throw ctx.httpError(400, 'Titel fehlt.')` (400–599). Other errors give 500.
- Admin actions: `await ctx.audit('item.deleted', user.id, 'Eintrag „…“ gelöscht', itemId)`; action `^[a-zA-Z0-9_.-]{1,64}$`.

### Data (`ctx.data`)

- `set` replaces. `update` needs an existing doc. Use plain objects, ISO dates, collection `^[a-z][a-zA-Z0-9]{0,31}$`, IDs of 1–128 chars without `/`. Sort and combine filters in memory.
- Set top-level `userId` to the owner's Discord ID string. DEMS purges these docs before `member.deleted`.

### Settings

Read `await ctx.settings.get()` on demand. Unset keys are absent. Keep secrets server-side.

### Hooks

`ctx.hooks.on(name, handler)` receives a copy after commit. Max 20 handlers per hook, 30 s each. Errors are logged.

`event.created`, `event.published` (also after creation of active events), `event.ended` (archived), `event.cancelled` get `{ event }`.
`event.updated` adds `changed` field names. `event.deleted` gets `{ eventId, origin }`. Editor origin is `{ plugin, ref }`, otherwise null.
`member.deleted` gets `{ userId }`. `registration.checkedIn` (first check-in) and `registration.corrected` (undo, status change, removal as `deleted`) get `{ registration, eventId }`.

### Events, registrations, members

- Events include drafts. Show members only `status === 'active'`. Link via `ctx.events.url(id)`.
- Registrations exclude guests and answers. Member search takes 2–50 chars and returns ≤20 matches.

### Discord (`ctx.discord`)

- `sendDM(userId, { text, link? })`, `sendChannelMessage(settingKey, { text, link? })` return false on delivery failure, throw on missing grant. Use a `channel` setting key, never a channel id.
- `text` 1–2000 chars, plain, German; nobody is pinged. `link` `{ label (1–80), url }` adds a button; `url` must point into DEMS: `ctx.events.url(id)` or `ctx.siteUrl('p/<id>/<param>')`.
- Per plugin and 10 min: 200 DMs, 30 channel posts, 500 role changes; beyond that `false` (roles: `{ ok: false, reason }`).
- Do not await messages in a route: `ctx.discord.sendDM(id, msg).catch(err => ctx.log.error(err.message))`.
- `listRoles()` lists assignable roles. Let admins choose via a role setting. Forbidden role changes throw.

### Other

- Register `ctx.profile.badges` once. Return ≤50 personal badges within 2 s, progress 0..1.
- Restrict theme changes to admin routes. CSS ≤50000 chars, no backslash, url() or @import.
- `ctx.siteUrl(hash)` builds a local link. `ctx.onDisable(fn)` has 2 s.

## Client: register(ui)

```js
export function register(ui) {
    const { escapeHtml, showToast, emptyState } = ui.helpers;
    async function save() {
        try {
            await ui.api.post('/items', { title: document.getElementById('mp-title').value });
            showToast('Gespeichert.', 'success');
        } catch (err) { showToast(err.message, 'danger'); }
    }
    ui.actions.register({ save });
    ui.addPage({
        access: 'member', title: 'Meine Liste', tab: { label: 'Meine Liste', icon: 'bi-list-check' },
        async render(container, param) {
            const items = await ui.api.get('/items');
            container.innerHTML = `<div class="mp-page"><input id="mp-title" class="form-control" maxlength="100">
                <button type="button" class="btn btn-primary" data-click="p:my-plugin:save"><i class="bi bi-save"></i> Speichern</button>
                ${items.length ? items.map(i => `<p>${escapeHtml(i.title)}</p>`).join('') : emptyState({ icon: 'inbox', title: 'Noch nichts da' })}</div>`;
        }
    });
}
```

- `ui.addPage({ access, title, render, leave?, tab? })` once: page `#p/<id>` (`#p/<id>/<param>` passes `param`). Render only into `container`. `tab` `{ label ≤ 30, icon 'bi-*' }`. `ui.navigate(param?)` goes there; `ui.setTabBadge(n)` shows a count.
- Markup events: `data-click`, `data-change` or `data-input` = `"p:<plugin-id>:<name>"`; handlers via `ui.actions.register({ name: (element, event) => … })` (name `^[A-Za-z][A-Za-z0-9]{0,39}$`, each once). Pass values in escaped `data-*` attributes (`element.dataset.id`).
- `ui.api.get/post/put/delete(path, body?, options?)` calls the own routes (`path` starts with `/`, no `..`, `//`); resolves the JSON, rejects with an `Error` carrying the German `error`.
- `ui.openEventEditor({ prefill, ref })` requires admin rights. Hooks get `event.origin.ref` (1–100 chars).
- `emptyState` takes an icon without `bi-` and action HTML. Both it and `avatar` return HTML.

### Markup and CSS (the CSP blocks inline code)

- No `setAttribute('style')` or `<script>`. Hide with `is-hidden`, show via `showElement`/`toggleElement`. For `data-style-color`, `data-style-background`, `data-style-border-color` (hex) and `data-style-width` (percent), call `ui.helpers.applyStyleData(container)` after setting `innerHTML`.
- Escape every interpolated value with `escapeHtml`; Markdown only through `renderMarkdownSafe`.
- DEMS classes: `glass-card`, `btn btn-primary|btn-outline-secondary|btn-danger|btn-sm`, `chip`, `form-control`, `form-label`, `form-select`, `text-secondary`. Icons only `<i class="bi bi-…"></i>`, never emojis.
- `client.css`: prefix every class (`.mp-…`); values only as tokens, e.g. `gap: var(--space-12)`: `--space-4|8|12|16|24|32|48`, `--font-size-xs|sm|md|lg|xl`, `--radius-sm|--radius|--radius-lg|--radius-pill`, `--text-primary|secondary|muted`, `--bg-card|glass|inset`, `--border-subtle|strong`, `--accent|--success|--warning|--danger|--info`.

## Common mistakes

- Invented methods (`ctx.db`, `ctx.discord.sendMessage`, `ctx.events.create`, `ui.render`).
- Exposing drafts, other members' data or secrets, unchecked `body` fields.
