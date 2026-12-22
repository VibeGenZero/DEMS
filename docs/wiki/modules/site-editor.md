---
id: site-editor
title: MiniPage editor, media, publication and history
type: module
tags: [minipage, site, editor, revision, permissions, history]
sources: [routes/siteEditor.js, routes/site.js, public/js/pages/minipage.js, utils/sitePages.js, utils/keyedLock.js, test/sitePages.test.js, test/devServer.test.js, routes/siteMedia.js, utils/siteCommon.js, utils/siteMedia.js, public/js/pages/site-editor.js, public/js/pages/site-media.js, public/js/pages/site-history.js, test/siteEditor.test.js, test/siteMedia.test.js, e2e/sitePublish.spec.js, e2e/siteEditor.spec.js, utils/siteBlocks.js, utils/siteLive.js, utils/siteSignals.js, utils/siteDesign.js, routes/siteDesign.js, public/js/pages/site-blocks.js, public/js/pages/site-fields.js, public/js/pages/site-live.js, public/js/pages/site-design.js, public/css/site.css, test/siteBlocks.test.js, test/siteLive.test.js, test/siteDesign.test.js, e2e/siteBlocks.spec.js, e2e/siteLiveState.spec.js, e2e/siteDesign.spec.js, e2e/siteCustomDesignState.spec.js, utils/eventListing.js, e2e/minipage.spec.js]
part_of: [architecture]
depends_on: [middleware, data-layer, auth-session]
see_also: [server, data-model, api-index]
---
# MiniPage editor, media, publication and history

> TL;DR: The MiniPage editor at `#website/editor` separates content and publication (`site.edit`) from design (`site.design`). Admins can use both. Each write checks the draft revision. Publication replaces the live snapshot and restoration changes only the draft.

## Reading a published page

- `GET /api/site` returns the public blocks of a public page, even if a member is signed in. All other modes produce the classic entry. The existing events API keeps its login requirement.
- `GET /api/site/member` requires authentication and accepted privacy terms. It includes public and members-only blocks on both public and members-only pages for confirmed guild members. A session without a confirmed membership can only receive the public projection. Role-restricted blocks need a matching Discord role. Hidden blocks stay hidden even for admins.
- Both endpoints take the layout from `sitePages/published` and resolve live sources per request. They return `{ mode, blocks, theme? }` with each block reduced to its display type and settings. The response omits revisions, authors, role assignments, stable ids and source fields. Both set `Cache-Control: private, no-store`.
- Setup and maintenance take precedence. An unavailable page falls back to the original login or events list. The frontend clears private content on logout (including a logout in another tab where storage is available), account deletion, an unauthorized event list response and before renewed consent, invalidating pending responses.

## Editing a page

Open „Mehr“ → „Website“ (`#website/editor`). A design-only user works with sample content and `/api/site/design`. For admins and members with `site.edit`, the editor reads the draft, current publication and list of published revisions. `pages/site-history.js` keeps up to 60 changes in memory. Typing in one field forms one undo step. Duplicating creates a new ID. Dragging or using the move buttons changes the order while keeping the IDs.

The preview uses the same `renderSiteBlocks` function as the live page. The default preview includes all non-hidden blocks. Guest preview shows only public blocks in public mode. The preview initially fits its column. Phone, tablet and desktop previews lay out at 375, 768 and 1200 CSS pixels and scale down to the available space. Selecting the same width again resets it. Expand the preview to use the whole workspace. Saving changes only the draft. Publishing requires a saved draft in public or members mode. Restoring replaces the draft and keeps the existing publication. Withdrawing returns the site to the classic entry.

The router, browser and logout action guard against losing unsaved input. Logout clears the editor and invalidates pending responses, including in other tabs when storage events are available. A network failure or version conflict leaves the local text intact. Retry a failed request or copy any edits before explicitly reloading a newer revision.

## Media library

The protected list and upload both use `/api/site/media`. Upload a raw image with its image content type, a URI-encoded `X-Media-Alt` (1–300 characters), `X-Media-Kind` (logo, banner, gallery or favicon) and optional `X-Media-Visibility` (private by default). Old event banner URLs keep using the event banner store.

The server checks the PNG, JPEG, GIF or WebP signature and decodes the first frame with Sharp. Input and stored image are each limited to 5 MiB. The decoded image may contain up to 24 million pixels and measure up to 8192 pixels on either axis. The server applies orientation, removes source metadata and saves a static WebP and a proportional preview within 360 × 360 pixels. Both use the same permission check and private no-store headers. A missing or inaccessible asset returns 404.

An image block supplies only its media ID. The server looks up its kind and alt text. Editors can use private assets in drafts. All images must be released before publication. Anyone with the URL can load a released asset, even when its block has a narrower audience. Remove it from the live version before making it private. The library lists references from the draft, publication and history. These references block deletion so snapshots stay restorable. The same lock protects page revisions, visibility changes and deletion.

Event templates and events can reuse a local library banner. Their references block deletion. An active event with both preview and banner enabled also blocks making its image private. The library uses generic labels for these references to keep private event titles out of the editor.

## Editor API

`routes/siteEditor.js` runs after the role refresh, setup and privacy checks. It calls `requirePermission('site.edit')` before reading any page. Successful responses use `Cache-Control: private, no-store`. Writes need the CSRF token and the current integer draft `revision` in the JSON body.

| Method and path relative to `/api/site/editor` | Result |
|---|---|
| `GET /draft` | Current draft. Use its revision for the next change. |
| `PUT /draft` | Save `mode`, `blocks` and `theme` as a new draft and return it. |
| `GET /published` | Full live page for editors, including role restrictions. |
| `POST /published` | Publish the stored draft, create a snapshot and return the new publication. |
| `DELETE /published` | Switch the live page to `classic` and return it. Draft content and history are retained. |
| `GET /history` | Published versions in descending revision order, each with `revision`, `mode`, `updatedAt`, `updatedBy`. |
| `GET /history/:revision` | One complete historical snapshot. |
| `POST /history/:revision/restore` | Copy the chosen snapshot into a new draft. The path names the historical revision, the body supplies the current draft revision. |

Malformed input returns 400, an absent snapshot returns 404 and a stale revision returns 409. A client handling 409 should keep unsaved input and load the latest draft for comparison.

## Storage and validation

`utils/sitePages.js` reads `sitePages/draft` and `sitePages/published` independently. A missing page defaults to revision 0 with mode `classic`, no blocks and an empty theme. This requires no migration. Modes are `classic`, `public` and `members`. Only approved theme fields are accepted.

`pageContent` accepts up to 50 blocks. Each ID must be unique and contain 1–64 ASCII letters, digits, underscores or hyphens. The server sorts by nonnegative `order` (defaults to input position) and renumbers from zero without replacing IDs. Visibility is `public`, `members`, `roles` or `hidden`. A `roles` block needs a nonempty `roleIds` array of Discord IDs. A `title` or `text` block has plain `settings.text` (up to 200 or 5000 characters respectively). An `imprint` block takes an HTTPS `settings.url` without credentials. A `discord` block accepts a direct HTTPS community invitation on `discord.gg/<code>` or `discord.com/invite/<code>`. Both URLs are limited to 2048 characters. Unknown types and invalid values are rejected. Only explicitly supported fields are stored.

`writeRevision` serializes writes in the single DEMS process using `createKeyedLock`. It checks the draft revision under the lock and increments it once per accepted action, including withdrawal. A single database batch saves the draft and, on publication, both the live copy and a new `siteHistory/<revision>` snapshot. An existing snapshot cannot be replaced. The session user and server clock supply `updatedBy` and `updatedAt`. Audit entries record the action and revision, plus the source revision on restore. They omit page content.

## Content blocks

`site-blocks.js` registers supported types and field definitions. The editor uses `site-fields.js` for repeated entries. The API applies `utils/siteBlocks.js` both on writes and on reads to remove unsupported fields. Unknown types fail writes, stay labelled in the editor and are skipped for visitors. Each block supports alignment (left, center, right), spacing (compact, normal, wide) and its own audience. All external destinations require HTTPS without credentials.

Hero images can carry up to three buttons. Links, partners, social media, header and footer hold up to twelve links each. Rules, accessible FAQ disclosures and named team members support up to twenty entries. Public team names are typed explicitly. No account data is joined. Nested media, including galleries of up to twelve images, use the same release and reference checks as single images. Public Markdown uses the article whitelist of `renderMarkdownSafe`. Raw embeds, images, style attributes and scripts are excluded. The real login and privacy routes remain separate from any page template.

## Live sources

An explicit privacy flag on an imported event (`hidden`, `private`, `isPrivate` or `visibility` set to `private`) overrides a previously approved preview. The event also drops out of published counts and countdowns.

`plugin` stores exactly `{ pluginId, blockId }`. The editor selects an active, explicitly public SDK 1.4 card from `/live`. The audience projection resolves it on each read and strips both IDs. Disabling the plugin invalidates the displayed MiniPage. Missing cards disappear.

`utils/siteLive.js` resolves a maximum of ten entries per block. The event list, next-event countdown and aggregate counts use explicitly released, active occurrences through their end. Each public card contains the title, start, approved text, local navigation target and an optional released upload path. Registration deadlines do not extend an event or grant access to it. Opening a public event resumes the same event after Discord login. The [event lifecycle](../concepts/event-lifecycle.md) governs actual registration. Polls require a confirmed member who may vote. Open games need a confirmed member, an active plugin, a seated host and remaining capacity. Public article cards use only the [community](community.md) summary. Empty and unavailable sources disappear individually.

Event cards accept a stored upload path or a released local banner or gallery image. The library lookup requires the exact local URL, an enabled preview and `includeBanner: true`. The library projection contains only `image: { id, alt }`. External URLs are omitted.

`GET /api/site/watch` is a one-shot event stream. A random version token from `X-Site-Events` closes the race between the initial read and observation. The signal has no content and triggers a new audience check on the normal read endpoint. Plugin cards subscribe even if the source is currently off. A games-only block subscribes for confirmed members. Switching a plugin refreshes the corresponding displays. There is one shared timer for the next event boundary. The browser closes the stream on route leave or logout. Draft previews use `GET /api/site/editor/live` behind the editor permission.

## Design and templates

The editor uses the library description when a logo is selected. On save and publication the server derives `logoAlt` from the released asset. Guest preview of a classic or members-only draft omits the page branding.

The six version 1 starter layouts are Gaming, Minimal, Community, Esports, Roleplay and Classic. Comparing a layout is read-only. Applying creates a local copy with undo. Classic switches the draft to the original login. Returning a live site to classic mode uses withdrawal. `site.design` can read released asset labels and the draft theme at `GET /api/site/design` and write `{ revision, theme }` with PUT. The response omits article content. A designer sees example text and cannot publish. Content-only editors preserve the existing design on save and restore.

The design source in „Design und Vorlagen“ controls how `resolveSiteTheme` handles local choices. Templates remain independent copies. Changing the source is reversible and does not delete the stored values.

| Source | Result |
|---|---|
| „Automatisch“ (default, no `theme.appearance`) | A loaded, enabled `#custom-theme` stylesheet with rules replaces untouched version 1 template defaults. Empty stylesheets and disabled plugins leave the template intact. The resolver compares a copy to the original defaults, so existing publications need no migration or republication. A changed color keeps the complete contrast-checked palette together. A deliberate selection equal to its template default is marked in the optional `theme.overrides` list. |
| „App-Design“ (`app`) | Inherit the app's scheme, font, corners, spacing and colors, even with no plugin. Remember local choices for switching back. |
| „Eigenes Seitendesign“ (`page`) | Use the saved page choices including copied template settings. Unset values still inherit. |

All three modes keep the logo, favicon and background image. Background images sit above the text. Text and accent colors each need at least 4.5:1 contrast against the selected background. All three media references must be public, including in the draft theme. `?design=standard` ignores site and plugin styling.

The login panel (`#login-minipage`), member panel (`#member-minipage`) and editor preview (`#site-preview`) share the same `.minipage` surface. A plugin can target all three with `.minipage` or `.minipage-title`. Source selection controls local tokens and attributes. A direct CSS rule still follows the browser cascade. Only the [theme API](../concepts/plugin-sdk.md) accepts custom CSS. Switching between admin preview and publication re-evaluates the source when the stylesheet finishes loading.

## Privacy and updates

A previously visible event card becoming private invalidates the current public projection. Changes between two hidden versions cause no public signal. Signals carry no titles or private fields.

## Entry layout

A nonempty public panel uses a two-column grid from 992 CSS pixels. A long page still starts below the measured header. On smaller screens the login precedes the public blocks. An empty panel leaves the original login layout unchanged. Timers inside a custom palette use the validated accent and foreground on the chosen background, independently of the visitor's light or dark preference. A countdown already contains the full first event. A directly following visible date list omits the same event, also in the editor preview. Lists elsewhere remain unchanged. The design panel shows each swatch's current hex value, including after undo.
