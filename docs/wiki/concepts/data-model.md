---
id: data-model
title: Data model — collections and document shapes
type: concept
tags: [data-model, schema, collections, events, registrations, users, postgresql]
sources: [routes/admin.js, utils/permissions.js, utils/inbox.js, utils/notificationDelivery.js, utils/sitePages.js, plugin-sdk/state.js, plugin-sdk/data.js, plugin-sdk/theme.js, plugins/custom-design/server.js, utils/calendarFeedStore.js, utils/registrationService.js, utils/userProfile.js, utils/sessionStore.js, routes/events.js, utils/eventUtils.js, bot/registration.js, utils/checkin.js, bot/threadSync.js, dev/seedData.js, utils/eventTemplates.js, utils/botSettings.js, ai/settings.js, ai/usage.js, utils/bootText.js, utils/permissionRoles.js, utils/siteMedia.js, utils/communityProfile.js, utils/communityPosts.js, utils/postInteractions.js, utils/siteDesign.js, utils/siteBlocks.js, utils/communityContacts.js, utils/communityGroups.js, utils/groupInvitations.js, routes/adminRules.js, utils/automationRuns.js, utils/discordDelivery.js, utils/discordDigests.js, utils/webPush.js]
depends_on: [data-layer]
see_also: [registration-flow, event-lifecycle, maintenance-mode, glossary, plugin-sdk]
---
# Data model — collections and document shapes

> TL;DR: Schemaless core collections, plus the plugin SDK's `pluginState`, `pluginSettings` (id = plugin id) and one namespaced `plugin:<id>:<coll>` per plugin collection. `events`, `registrations`, `comments`, `auditLogs`, `polls`, `eventTemplates` use auto ids; `pollVotes` uses `<pollId>_<userId>`; `users` and `calendarFeeds` use the Discord user id; `aiUsage` uses the local day `YYYY-MM-DD`; `botMessages/templates`, `botSettings/config`, `maintenanceSettings/config`, `systemSettings/config`, `privacyPolicy/current`, `aiSettings/config`, `appearance/config` are singleton documents; `devMeta/seed` exists only in dev mock mode. All dates are ISO-8601 strings. Shapes are defined by the code that writes them (no schema file) — the producers are listed per collection.

```mermaid
erDiagram
  events ||--o{ registrations : "eventId"
  events ||--o{ comments : "eventId"
  users ||--o{ registrations : "userId"
  users ||--o{ comments : "userId"
  users ||--o{ notifications : "userId"
  users ||--o{ notificationOutbox : "userId"
  users ||--o| calendarFeeds : "userId"
  registrations }o--o{ users : "guests[] / pendingGuests[].userId"
  auditLogs }o--|| users : "adminId"
  polls ||--o{ pollVotes : "pollId"
  events |o--o| polls : "sourcePollId"
```

## eventReports (event ID)

Independent `draft` and `published` versions contain plain summary text, result rows `{rank, name, value}`, released gallery IDs and the choice to display aggregate feedback. Registration answers and individual ratings are never copied. Withdrawing clears `published` and keeps the draft.

## eventTeams (event ID)

Confirmed assignments hold `teams[]` with `name`, `capacity` (0 means unlimited) and `members` containing participation IDs. A `revision` invalidates competing previews. Guests use the established `registrationId#guestId` form. Only accepted participations still present in the event appear on read.

## eventLibraries (member ID)

`favorites` and `recent` hold event IDs only. Recent dates are deduplicated and capped at 20. Every read resolves currently visible, active and unexpired dates again. Account deletion removes the document.

## events (auto id) — written by `POST/PUT /api/admin/events*`

| Field | Type | Meaning |
|---|---|---|
| `title`, `description` | string | description is Markdown (EasyMDE), ≤5000 chars |
| `aiNotes` | string | extra details only the AI assistant reads, default `''`, ≤ 4000 chars (`checkEventFields`); admin-only in answers (`ADMIN_EVENT_FIELDS` in `toPublicEvent`: only `GET /api/events/:id` for an admin carries it); shared by series (`SERIES_FIELDS`) and templates (`TEMPLATE_FIELDS`), copied by duplicates; editor field `#event-ai-notes` on step 1 |
| `status` | `draft` \| `active` \| `archived` \| `cancelled` | only `active` is listed and accepts registrations; `draft`/`archived` answer 404 to non-admins (`isEventVisibleTo`) |
| `startDate`, `endDate` | ISO string or `''` | |
| `registrationDeadline`, `unregisterDeadline` | ISO string or `''` | optional Anmeldeschluss / Abmeldeschluss (W-03); `''` or missing = none; must lie before the end; series dates keep the distance to their start |
| `maxParticipants` | int | `0` = unlimited; guests count against it |
| `accessMode` / `requiredRoles` | `open` \| `role-required` / role id[] | role gate for registration |
| `approvalMode` | `manual` \| `instant` | `instant` → accepted directly, `manual` → pending |
| `program` | `[{id, title, start, end?}]` | Up to 40 ordered, non-overlapping points. Integer minute offsets from the event start move with a series or a time change. |
| `requirements` | `{allRoles?, anyRoles?, attended?}` | Arrays of role or event IDs. All selected groups must match. Only admins receive referenced IDs. |
| `publication`, `releaseDelivery` | administrative objects | The first stores one draft release plan with ISO `at`, IANA `timeZone`, optional explicit announcement channel and state. A separate delivery record marks the dispatch attempt before a Discord call. |
| `coOrganizers` | `[{userId, edit, registrations}]` | Explicit grants for one date only. Admins can assign up to 20 verified members. No transfer on duplication, series propagation or extension. Omitted from public event objects. |
| `assignRoleId` | role id or `''` | role given on acceptance, removed on unregister |
| `formFields` | `[{ label, type, required, options[], description }]` | see [form-fields](form-fields.md) |
| `allowGuests` | bool (default true) | |
| `allowTentative` | bool (default false) | „Vielleicht“ / Ersatzbank allowed (B-17); turning it off keeps existing tentative registrations |
| `category` | string | UI only, not validated |
| `bannerUrl` | string | empty, an external http(s) URL or the path `/uploads/banners/<uuid>.<ext>` of an uploaded banner (W-12; file in `UPLOAD_DIR`, see [utils](../modules/utils.md)); checked by `validateEvent`. Series and duplicates copy the value, so several events can share one file |
| `accentColor` | string | hex colour only (`validateEvent`) |
| `location` | `{ text, channelId, channelType }` or `null` | |
| `reminderHours` | `[{ hours, sent }]` (legacy: number, normalized by `utils/reminders.js`) | `sent` is the only duplicate protection; kept on save while `startDate` is unchanged — see [reminders-presence](reminders-presence.md) |
| `customBotMessages` | `{ registration?, accepted?, rejected? }` | per-event DM templates |
| `checkinMessage` / `checkinEnabled` / `checkinCode` | string / bool / 6-digit string | code never leaves the admin area (`toPublicEvent`); admins read it via `checkin-stats` |
| `announceChannelId` | string | own announcement channel of the event (B-11), `''` = default (bot center, else `DISCORD_ANNOUNCE_CHANNEL_ID`); `''` or a Discord id (`checkEventFields`); shared by series (`SERIES_FIELDS`) and templates (`TEMPLATE_FIELDS`) |
| `autoCreateChannels`, `channelConfig` | bool, `{ type: voice\|text\|both, voiceName?, textName? }` | private event channels |
| `discordChannelId`, `discordTextChannelId`, `discordScheduledEventId` | id or null | set by the bot; duplicates and new series dates start without `discordScheduledEventId` |
| `discordScheduledEventStatus` | `scheduled` \| `active` \| `completed` \| null | last status the bot set on the Discord server event (B-09); cleared with the id |
| `discordCleanup` | `pending` | `done` | null | clean-up after archive/cancel (channels, event role, B-10): `pending` while the bot could not run it, `done` afterwards, null after a reactivation; server-only, copies start without it |
| `recurring`, `recurringInterval`, `recurringUntil`, `seriesId` | bool, `weekly`\|`biweekly`\|other=monthly, `YYYY-MM-DD`, uuid | series instances share `seriesId` |
| `eventStartNotificationSent` | bool | start DM sent once |
| `registrationClosedRefreshed` | bool | announcements refreshed once after the registration deadline (W-03); reset when an edit moves the deadline (`keepDeadlineRefreshFlag`) |
| `sourcePollId` | poll id or `''` | date poll the event was created from (informative) |
| `origin` | `{ plugin, ref }` or absent | plugin that created the event (plugin SDK, „Übernehmen“): set only by `POST /api/admin/events` from `pluginOrigin` (checked by `validatePluginOrigin` in `plugin-sdk/coreHooks.js`: known, switched-on plugin with `events:draft`, `ref` 1…100 chars trimmed; else 400 „Ungültige Plugin-Herkunft.“); a series stores it on the first date only; `PUT` ignores `origin`/`pluginOrigin`, duplicates, series extensions and templates never copy it; admin-only in answers (`ADMIN_EVENT_FIELDS`), in every plugin hook payload of the event (`toPluginEvent`) |
| `slots` | `[{ id, name, emoji, capacity }]` or absent | role slots, see [role-slots](role-slots.md); with slots `maxParticipants = Σ capacity` and `allowGuests = false` |
| `announcements` | `[{ channelId, messageId, intro }]` (max 5) | Discord announcements that are kept up to date live; `intro` = rendered ping line (role mentions, `@everyone`, text) kept on every refresh (B-05; records from before have none until their first refresh) |
| `announcementFailedAt` | ISO string or null | Admin-only failure marker for an event announcement, cleared after successful delivery |
| `discordThread` | `{ guildId, threadId }`, `null` or absent | discussion thread of the event (B-14); written only by `POST /events/:id/announce`, never taken from a request body; `null` in duplicates and series copies; public (the event page links it) |
| `discordThreadClosed` | boolean or absent | the scheduler locked and archived `discordThread` after the end (#169, `closeEndedEventThread` in `bot/scheduler.js`); set once Discord answered, a thread deleted in Discord counts as closed. `false` again in a duplicate, a new series date and whenever announcing stores a new thread; a save whose times are no longer over (`keepThreadClosedFlag`, `utils/eventListing.js`) sets it `false` and reopens the thread (`reopenEventThread`) |
| `createdAt`, `createdBy`, `updatedAt` | ISO, user id, ISO | |

## registrations (auto id) — written by `utils/registrationService.js`

`{ eventId, userId, userName, status: pending|accepted|waitlisted|offered|tentative|rejected (offered = waitlist offer, B-15; tentative = „Vielleicht“, on the bench without a place, B-17), offer?: { offeredAt, expiresAt } (only while offered, null after a decision), tentativeAt? (time of the „Vielleicht“ answer; kept when the registration leaves the bench, which resets `createdAt`), formAnswers: { [fieldLabel]: string|boolean }, guests: userId[], pendingGuests: [{ userId, displayName, avatar, status: pending|accepted }], source: web|discord|admin (admin = entered by an admin, W-06), createdAt, checkedIn?, checkedInAt? (code, admin or Discord check-in; only `accepted` registrations carry one, cleared to `false`/`null`), guestCheckins?: { [guestUserId]: { checkedIn, checkedInAt, checkinInvitedAt } } (check-in of each listed guest, #110; only ids in `guests` count), slotId?, preferredSlotId?, altSlotIds? }`

`checkinInvitedAt?` (B-07, ISO string) = when the Discord check-in invitation was sent (written before the DM; at most one per registration, kept when a new code is generated); never contains the code.

`approvalMessage?: { channelId, messageId }` (B-06) = where the request of a pending registration was posted in the approval channel; set by `sendApprovalRequest`, read when the request is closed; not secret, never shown to members.

Slot fields exist only on slot events: `slotId` = the slot actually taken (`null` on the waitlist), `preferredSlotId` = main role, `altSlotIds` = fallback roles in slot order.

## users (id = Discord user id) — written by `utils/userProfile.js`, `bot/registration.js#ensureUserProfile`

`{ id, username, displayName, avatar (URL), acceptInvitations (bool), startPage? ('events' or 'home'), widgetOrder? and hiddenWidgets? (arrays of dashboard widget IDs), notifications?: { reminders, changes, waitlist } (bool each, W-16; missing field or key = on), welcomeSentAt? (ISO, B-02: the bot center welcome message was sent; written by `utils/botSettings.js#sendWelcomeOnce`), privacyAcceptedVersion? (int, #138: accepted privacy policy version; `utils/userProfile.js#savePrivacyAcceptance`), privacyAcceptedAt? (ISO), createdAt, updatedAt }`

Read in full by the admin member overview (W-15, `GET /api/admin/members`, `utils/memberOverview.js`): `createdAt` shows as "Dabei seit", `updatedAt` (login or settings save) and the registration times give "Letzte Aktivität".

## communityContacts, communityGroups and communityGroupEvents

`communityContacts/<sorted Discord ID pair>` stores `{ id, senderId, receiverId, state, createdAt, updatedAt }` for a pending, confirmed or ended relationship. The external request ID is a fresh UUID on each new invitation.

`communityGroups/<uuid>` stores `{ id, name, description, bannerId, leaderId, members, invites, createdAt, updatedAt }`. Members have their own membership UUID, user ID and join time. Invitations have an ID, user ID and creation time. `communityGroupEvents/<groupId>_<eventId>` stores `{ groupId, eventId, recipients, createdAt }`. Recipients are membership IDs. [Contacts and groups](../modules/community.md#contacts-and-groups) never write to the Spielersuche plugin.

## communityPosts and interactions

`communityPosts/<uuid>` holds `{ title, summary, markdown, category, imageId, pinned, scope, roleIds, discordApproved, discordChannelId, status, publishedAt, version, requiresConfirmation, notify, createdAt, createdBy, updatedAt, updatedBy }`. Scope is `members`, `roles` or `public` (explicit public summary only). Status is `draft`, `scheduled`, `published` or `withdrawn`. See [publishing and the delivery hook](../modules/community.md#community-posts).

`communityComments/<uuid>`, `communityConfirmations/<postId>_<version>_<userId>` and `communityReactions/<postId>_<version>_<userId>_<type>` each store `{ postId, version, userId, createdAt }`. Comments add `displayName` and `text`. Reactions add `type`. A later version has a separate set of interactions. Account deletion removes the user's records from all three collections.

## memberProfiles and directorySettings

`memberProfiles/<Discord user id>` holds `{ directory, acceptContacts, publicId, description, games, interests, platforms, playTimes, bannerId, badgeIds, visibility, updatedAt }`. Lists contain strings. Each `visibility` entry (description, games, interests, platforms, playTimes, banner, badges, gamertags, commonEvents) defaults to `private` and can be set to `members` or `contacts`. The opaque UUID `publicId` is removed on withdrawal. Deleting the account also deletes this document.

`directorySettings/config` holds `{ enabled, updatedBy, updatedAt }`. The [directory](../modules/community.md) defaults to off. This setting alone never opts a member in.

## sitePages and siteHistory

One installation has a `sitePages/draft` and an independent `sitePages/published`. Each page holds `{ revision, mode, blocks, theme, updatedBy, updatedAt }`. The server assigns revisions and timestamps. Publication creates one immutable `siteHistory/<revision>`. Restoring a snapshot copies its content into a fresh draft. An absent publication means classic login. See [MiniPage](../modules/site-editor.md) for block settings, role filtering and concurrency.

The optional event field `sitePreview` contains `enabled`, `text` and `includeBanner`. Only true booleans opt in. Each MiniPage block may store `align` and `spacing`, and a theme can include `logoId`, `backgroundId` and `faviconId`. The server copies a released logo's alt text into the optional `logoAlt` field. Older pages fall back to a generic label. See [design](../modules/site-editor.md#design-and-templates).

`theme.appearance` accepts `app` or `page`. Missing means automatic inheritance, including for existing versions. `theme.overrides` optionally marks deliberate template values that match their defaults. Each entry must be unique, name an existing setting and be one of `colors`, `font`, `radius`, `spacing`. Neither field contains CSS.

## siteMedia and siteMediaFiles

`siteMedia/<uuid>` stores `{ kind, alt, visibility, ownerId, width, height, bytes, format, createdAt }`. The UUID identifies an asset independently of file names. `siteMediaFiles/<uuid>` and `siteMediaFiles/<uuid>-preview` each hold a base64 WebP string under `data`. Keeping them separate avoids fetching the images when listing metadata. One batch creates or deletes all three records. An image block references its asset by `settings.mediaId`. Draft, live and historical references prevent removal. See [media library](../modules/site-editor.md#media-library).

## permissionRoles/config

The admin role editor stores `{ version, roles, updatedBy, updatedAt }`. Each role has a stable `id`, a unique `name`, `discordRoleIds: string[]` and `permissions: string[]`. Version 0 represents the initial configuration. Only an administrator can save the next version. The server audits the IDs of added, changed and removed roles. An absent document grants no delegated permissions. `utils/permissions.js` checks the current session roles against the assignments, taking the union of known keys. Only the existing Discord admin check confers admin status. See [auth-session](auth-session.md).

## notificationOutbox

`users/{id}.delivery` optionally contains `{ frequency, quiet, channels }`. The existing `notifications` switches are authoritative for reminder, change and waitlist DMs. The outbox uses the same deterministic document IDs as the inbox. Each pending row contains `{ userId, type, sourceId, message, eventId, expiresAt, status, deliverAt }` with ISO timestamps. Claimed, sent and dropped rows keep only the recipient, status and optional timestamp. Account deletion clears both collections.

## notifications

Registration decisions increment `registrations.statusRevision` so successive changes on the same registration can be delivered separately. `utils/memberNotices.js` uses the registration ID and transition, a comment reply ID, the event update timestamp or a reminder time as the delivery identity. A failed delivery never rolls back the source change.

`utils/inbox.js` uses the hex SHA-256 digest of the JSON array `[userId, type, sourceId, eventKey]` as document id. A new transition needs a distinct `eventKey`. A retry uses the same key and preserves the first message and read time.

- Active rows store these four values, a plain text `message`, an optional internal `target` (`{ type, id }` or null), ISO `createdAt` and nullable ISO `readAt`.
- Deletion replaces the document with `{ userId, deletedAt }` so that retries cannot restore its contents. Account deletion, a users reset and the mock reset also erase these markers.
- [User routes](../modules/routes-user.md) return the display fields to the recipient. The source and event keys stay server-side.

## comments (auto id) — `POST /api/events/:id/comments`

Only on an existing event; deleting the event (or its series) deletes its comments (`utils/eventComments.js`), migration `001-remove-orphan-comments` removed those older deletions left behind.

`{ eventId, userId, userName, userAvatar, text (≤1000), isAdmin, replyTo (comment id|null), createdAt, source?: web|discord (missing = web), discordMessageId?, editedAt? }` — the last three come from the thread sync (B-16): `discordMessageId` = the thread copy of a web comment or the Discord message a comment came from; `editedAt` = last Discord edit — `userAvatar` is the session avatar URL at posting time; comments written before F-11 store it wrapped (`cdn.discordapp.com/avatars/<id>/<URL>.png?size=64`), `GET /api/events/:id/comments` unwraps it.

## automationRules and automationRuns

`automationRules/<uuid>` holds `{ rule, version, active, activatedAt, updatedAt, updatedBy }`. The value carries `schemaVersion: 1`, title, optional event scope, trigger, conditions and actions. The saved version increments on edits and state changes. A user reset clears rules and execution records.

`automationRuns/<digest>` uses the rule ID, trigger, threshold and event or member milestone for restart-safe claims. Records contain rule ID, version, event ID where applicable, time, attempts, state and step statuses. They exclude parameters, names, message bodies, form answers and raw error text. Saving an edited rule does not repeat the same trigger.

## auditLogs (auto id) — `utils/eventUtils.js#addAuditLog`

`{ action, adminId, details, targetId, timestamp }`. Actions: `CREATE_EVENT`, `UPDATE_EVENT`, `NOTIFY_EVENT_CHANGE`, `UPDATE_EVENT_STATUS`, `CANCEL_EVENT`, `START_EVENT`, `END_EVENT`, `DELETE_EVENT`, `DELETE_SERIES`, `DUPLICATE_EVENT`, `GENERATE_CHECKIN`, `EXPORT_REGISTRATIONS`, `MESSAGE_PARTICIPANTS` (W-09), `UPDATE_REGISTRATION_STATUS`, `MOVE_REGISTRATION_SLOT`, `CREATE_POLL`, `UPDATE_POLL`, `CLOSE_POLL`, `ANNOUNCE_POLL`, `DELETE_POLL`, `DECIDE_POLL`, `ANNOUNCE_EVENT`, `SYNC_DISCORD_EVENT`, `UPDATE_TEMPLATES` (bot messages), `CREATE_EVENT_TEMPLATE`, `UPDATE_EVENT_TEMPLATE`, `DELETE_EVENT_TEMPLATE` (W-10), `UPDATE_BOT_SETTINGS`, `UPDATE_SYSTEM_SETTINGS` (#138, details `{ keys }`), `UPDATE_AI_SETTINGS` (details `{ keys }`, never values), `UPDATE_PRIVACY_POLICY` (#138, details `{ version }`), `UPDATE_MAINTENANCE`, `PANIC_MODE_ACTIVATED`, `PANIC_MODE_DEACTIVATED`.

## polls (auto id) — written by `routes/admin.js` and `utils/pollStore.js`

`{ title, description, options: [{ id, startDate, endDate }], deadline, status: open|closed|decided, accessMode, requiredRoles, labels: { yes, maybe, no }, winnerOptionId, eventId, announcements (`[{ channelId, messageId, intro }]`), createdBy, createdAt, updatedAt, closedAt }` — see [date-polls](date-polls.md).

## pollVotes (id = `<pollId>_<userId>`) — written by `utils/pollStore.js#savePollVote`

`{ pollId, userId, userName, yes: optionId[], maybe: optionId[], updatedAt }`; an empty vote is deleted.

## sessions (id = SHA-256 of the session id) — written by `utils/sessionStore.js`

`{ data (JSON text of the express-session data: cookie, user, csrfToken, oauthState), expiresAt (ISO), updatedAt }`. Expired documents are deleted when read and every 6 h (`pruneExpired`). Not seeded, and neither `npm run dev:reset` nor the admin system reset wipes them — logins survive both.

## calendarFeeds (id = Discord user id) — written by `utils/calendarFeedStore.js`

`{ userId, token, createdAt }` — the member's calendar subscription (`GET /calendar/<token>.ics`, see [routes-user](../modules/routes-user.md#calendar-subscription)). `token` = 32 random bytes as base64url (43 characters), stored in plain text so the profile can show the link again; renewing overwrites the document with a new token, ending deletes it. Kept apart from `users` on purpose: admin answers spread `users` documents, the secret must never travel with them. Deleted with the account (`DELETE /api/user/account`, same batch) and by the admin system reset together with the target `users`; `npm run dev:reset` wipes it (`SEED_COLLECTIONS`), no seed documents.

## eventTemplates (auto id) — written by `routes/admin.js` (`/api/admin/event-templates`, W-10)

`{ name (unique ignoring case, ≤ 80), settings, createdAt, createdBy, updatedAt, updatedBy }` — shared by all admins, at most 50. `settings` holds only `TEMPLATE_FIELDS` of `utils/eventTemplates.js` with event shapes (see the events table): `title`, `description`, `aiNotes`, `bannerUrl`, `accentColor`, `category`, `location`, `maxParticipants`, `accessMode`, `requiredRoles`, `approvalMode`, `allowGuests`, `allowTentative`, `slots`, `assignRoleId`, `formFields`, `reminderHours` (`[{ hours }]`, no `sent`), `checkinMessage`, `autoCreateChannels`, `channelConfig`, `customBotMessages`. Never dates, deadlines, status, series fields, Discord ids, announcements or the check-in code. Applying a template in the wizard copies the settings once; events keep no link to it. An uploaded banner in `settings.bannerUrl` counts as used for the banner clean-up. Not wiped by the admin system reset.

## aiUsage (id = local day `YYYY-MM-DD` in `TIMEZONE`) — written by `ai/usage.js`

`{ memberQuestions, adminRequests, inputTokens, outputTokens, errors }` — counters only, never question or answer text. `pruneUsage` deletes documents older than 90 days (at start and every 6 h); `questionsToday` feeds the daily limit of `ai/limits.js`.

## Plugin SDK collections — written by `plugin-sdk/state.js`, `plugin-sdk/data.js` and `plugin-sdk/theme.js`

Spielersuche stores optional play windows in `availability`, per-host recurrence state in `series` and short-lived handoff data in `eventSources`. Existing templates need no conversion. Optional plugins keep independent collections. Tournament brackets snapshot team keys and labels. Giveaway `entries` link members to opaque draw keys. Birthday dates and greeting consent use separate owner records. Community-level `entries` form an append-only ledger of credits and reversals. These member records use the SDK owner field for erasure even while their plugin is disabled.

| Collection | Id | Shape |
|---|---|---|
| `pluginState` | plugin id | `{ enabled, enabledAt, enabledBy, confirmedVersion, confirmedPermissions[], collections[], lastError, lastErrorAt }` (`normalizeState` defaults missing fields); `confirmed*` only for custom plugins (the trust confirmation); `collections` = every `coll` the plugin wrote to, recorded before the first write so purge and „Daten löschen“ find it; an entry without a plugin folder = „Verwaist“. Kept by the system reset |
| `pluginSettings` | plugin id | `{ values: { <setting key>: value } }`; secrets in plain text, answered only as `{ set }` (`readPublicSettings`); wiped by reset target `pluginData` / `users` and by „Daten löschen“ |
| `pluginThemes` | plugin id | `{ css, publishedAt, draft, draftAt }` (`plugin-sdk/theme.js`, written only through `ctx.theme` after `checkThemeCss`, unreachable via `ctx.data`); read by `GET /theme.css` (`css`) and `GET /theme-preview.css` (`draft` or `css`); wiped by reset target `pluginData` / `users` and by „Daten löschen“ |
| `plugin:<id>:<coll>` | auto or plugin-chosen (1–128 chars, no `/`) | whatever the plugin stores (`ctx.data`); reserved field `userId` (Discord id string) → deleted on account deletion (`purgeUser`); e.g. `plugin:event-submissions:submissions`, `plugin:custom-design:designs` (`draft` and `published` sources `{ tokens: { dark, light }, corners, font, css, error?, updatedAt, updatedBy }`) |

The optional community plugins have separate namespaces. `plugin:challenges:goals` stores the target, period, audience and milestone and notification timestamps. Progress comes from unique accepted registration IDs. `plugin:event-gallery:images` contains metadata, moderation state and scope. `plugin:event-gallery:files` stores the two sanitized image variants under the same ID. Both use `userId` for erasure. `plugin:applications:forms` holds versioned definitions. `plugin:applications:entries` stores applicant-owned snapshots with answers, original reviewer scope, status, revision and separate private note and feedback.

See [plugin-sdk](plugin-sdk.md).

## Singletons

| Document | Fields |
|---|---|
| `botMessages/templates` | Registration, acceptance, rejection, news, reminder, change and report template strings. |
| `discordDeliveries/<key>` | `{ key, channelId, messageId, state, updatedAt, fingerprint, revision }` per news item, report or overview page. A weekly key includes the local Monday. No message bodies. |
| `discordDigestSettings/config` | `{ weekly, overview }` as selected public text channels. Missing or empty values disable publishing. |
| `botSettings/config` | `statusType`, `activityType`, `activityText`, `dmNotifications`, `reminderEnabled`, `eventStartNotifications`, `autoChannelCreation`, `announcementThreads` (B-14), `autoUpdatePresence`, `autoStatusCalendarEvents`, `announceChannel`, `welcomeMessage`, `waitlistConfirmation` (B-15, default true), `waitlistConfirmHours` (B-15, whole hours 1–72, default 12), `updatedAt` |
| `aiSettings/config` | `communityAssistant` (bool, default false), `memberWeb`, `memberDiscord`, `adminAssistant`, `teaserEnabled` (bool, default true), `teaserText` (1–120), `assistantName` (1–40), `extraInstructions` (≤1000), `memberQuestionsPerHour` (1–200, default 20), `dailyQuestionLimit` (0–100000, default 500, 0 = no limit), `updatedAt` — `ai/settings.js` (defaults for missing keys, cached until the next save); the connection itself (provider, key, model) lives in `systemSettings/config` |
| `maintenanceSettings/config` | `warningEnabled`, `warningText`, `loginDisabled`, `registrationDisabled`, `plannedMaintenance`, `plannedMaintenanceStart/End/Text`, `panicMode`, `panicActivatedAt`, `panicActivatedBy`, `updatedAt`, `updatedBy` |
| `systemSettings/config` | `values` (`{ KEY: string }`: the database-backed configuration of `utils/systemConfig.js#MANAGED_KEYS` plus the generated `SESSION_SECRET`; secrets in plain text, never returned by the API), `setupCompletedAt` (ISO or missing), `setupSource` (`wizard` \| `env`), `updatedAt`, `updatedBy` — see [configuration](../ops/configuration.md) (#138) |
| `privacyPolicy/current` | `markdown` (≤ 50000; `''` = no policy), `version` (int, +1 per changed text, kept when removed, so a later policy is new for everyone), `updatedAt`, `updatedBy` — `utils/privacyPolicy.js` (#138) |
| `appearance/config` | `mode` (`dems` \| `server` \| `custom`, default `dems`), `customText` (≤ 24, trimmed, kept when another mode is chosen), `updatedAt`, `updatedBy` — `utils/bootText.js` (`getBootSettings`, `saveBootSettings`, `resolveBootText`, cached); what the dots of the boot screen form, delivered as `boot.text` of `/api/server-info` |
| `devMeta/seed` (mock only) | `seededAt` |

## Gotchas

- `formAnswers` is keyed by the field **label** — renaming a form field orphans existing answers in UI and CSV.
- `botSettings/config` is read through `utils/botSettings.js` (defaults for missing keys, cached until the next save); every switch has an effect since B-02 — see [reminders-presence](reminders-presence.md).

## pushDevices and pushQueue

`pushDevices/{deviceReference}` stores the owner, random grant, public application key, browser subscription, registration and expiry dates. Treat the endpoint and keys as confidential. `pushQueue/{notificationId}` holds the recipient, type, source, possible plugin and expiry, intended grants and delivery schedule. No message content is needed for push. Both collections are runtime-only and excluded from recovery archives. See [community app](../modules/community-app.md).
