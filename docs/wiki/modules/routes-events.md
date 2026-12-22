---
id: routes-events
title: routes/events.js — event endpoints for logged-in members
type: module
tags: [api, events, registration, checkin, comments, series, participants]
sources: [routes/events.js, utils/liveEvents.js, test/eventLive.test.js, test/liveRefresh.test.js, e2e/liveRefreshState.spec.js, routes/eventReports.js, utils/eventReports.js, utils/eventPublication.js, routes/eventTeams.js, routes/eventAttendance.js, utils/eventProgram.js, utils/checkinReference.js, utils/eventTeams.js, routes/eventManagement.js, utils/eventAccess.js, utils/bookingConflicts.js, utils/checkin.js, utils/threadSync.js, utils/registrationService.js, utils/eventUtils.js, utils/eventListing.js, utils/waitlistOffers.js, utils/tentativeRegistration.js, utils/eventComments.js, test/devServer.test.js]
part_of: [architecture]
depends_on: [middleware, utils, data-layer, bot]
see_also: [registration-flow, event-lifecycle, api-index]
---
# routes/events.js — event endpoints for logged-in members

> TL;DR: Mounted at `/api/events`. Every route needs a login (`router.use(requireAuth)`, no public preview); `router.param('id')` answers 404 to non-admins for drafts, archived events and events with explicit privacy flags on every `/:id` route. Lists and reads events, and lets members register/unregister, check in with a code, see participants and write comments. Registration logic itself lives in `utils/registrationService.js`.

## Single-event management

`/api/event-management` lists only authorized dates. `utils/eventAccess.js` resolves `events.manage` and `registrations.manage` or explicit grants on the requested document. An assigned editor can read a draft and edit its basic content and dates. Only global editors can create or publish. Admin assignment remains in `PUT /api/admin/events/:id/organizers`. The registration operation verifies the expected event ID and the grant again inside the lock. All mutations are audited. Public details expose display names and permission flags only. The list supplies `meta.canManage`, `meta.timeZone` and per-occurrence availability and personal status.

## Organizer tools

Under `/api/event-management/:id`, `GET /teams`, `POST /teams/preview` and `POST /teams/confirm` require registration management rights. The actor-specific preview expires after 15 minutes or a restart. Confirmation compares the current accepted participation list and the previous assignment revision under the event lock. A stale proposal returns 409. `GET /attendance` shows counts and names of accepted members and guests. `POST` and `DELETE /attendance/qr` issue or revoke the short-lived scan reference.

## Published reports

Editors of a finished event manage a draft under `/api/event-management/:id/report`. A separate `/publish` action copies the reviewed version to a public-to-members snapshot, or withdraws it on DELETE. `GET /api/event-reports` and `GET /api/event-reports/:id` require authentication, a current eligible date and a published report. This dedicated read does not open the normal archive routes. Gallery images must be released. The optional official feedback plugin contributes only count and average from at least three valid ratings.

## Endpoints

The overview projects each date in `seriesDates` with its own category, banner, accent colour, access mode, capacity, registration deadline and personal status. A description that differs from the representative is included for per-date search.

| Method | Path | Auth | Behaviour |
|---|---|---|---|
| GET | `/` | user | active events (`?status=` other than `active` needs admin → 403), `?upcoming=1` (overview: drops events whose end — `endDate`, else start + 2 h, `isEventOver` — has passed, before series are grouped), `?category=`, `?search=` (title/description), `?page`/`?limit` (default 20); adds `currentParticipants` (= `places.taken`: accepted and pending registrations with their guests and open guest invitations), `places` (built by `describePlaces`: `taken`, `capacity`, `guests`, `pending`, `waitlist`, the sentence `text` e.g. "5 von 20 Plätzen belegt (inkl. 1 Gast, 1 Anfrage offen)" and `waitlistText`), `myStatus` (`myRegistrationStatus`: own `accepted`/`pending`/`waitlisted`, `guest` in an accepted or pending registration of someone else, else `null`) and `slotSummary` for slot events; series collapsed to one representative (`pickSeriesRepresentative`: first date not over, a running one included) with `seriesDates[]`; sorted by `startDate` |
| GET | `/live` | user | all active upcoming dates in one batch, or `?id=…` for one authorized detail and its visible series dates. Counts, slots and own state only. The private ETag is checked after authentication and visibility. An unchanged response has status 304. |
| GET | `/series/:seriesId` | user | all events of a series visible to the user (no `draft`/`archived` for non-admins) with `currentParticipants`, `places` (+ `slotSummary`), sorted by start |
| POST | `/:id/checkin/qr` | user | `token` from the fragment, never a manual code. Confirms one accepted member or guest through the same locked `checkInMember` as Discord. |
| GET | `/:id/conflicts` | user | advisory accepted bookings overlapping this event, including guests |
| GET | `/:id/share-qr` | user | PNG generated locally from `buildEventUrl`, active events only |
| GET | `/form-options` | user | `{ roles (non-managed), channels (public only) }` for form pickers; cached 60 s in memory |
| GET | `/:id` | user | event via `toPublicEvent` (no `checkinCode`), plus `checkinEnabled`, `currentParticipants`, `places` (as in the list), `waitlistCount` (= `places.waitlist`), `createdByName`, `slotSummary` (slot events) |
| POST | `/:id/register` | user + `checkRegistrationAllowed` | body `{ formAnswers, guests, slotId, altSlotIds, tentative }` (`tentative: true` = „Vielleicht“, B-17) → `registerUserForEvent` → `{ id, status, message, slotId, isAlt }` or `{ error }` with mapped HTTP status |
| PUT | `/:id/register/slot` | user + `checkRegistrationAllowed` | body `{ slotId }` → `switchOwnSlot` (free slots only, 409 when full; 400 after the end or the registration deadline) → `{ status, slotId, message }` |
| POST | `/:id/register/confirm` | user + `checkRegistrationAllowed` | „Fest zusagen“ (B-17): `confirmTentativeRegistration` (`utils/tentativeRegistration.js`) → `{ id, status, message, slotId }`; 400 „Du stehst nicht auf der Ersatzbank.“ (`not_tentative`), `event_ended` / `registration_closed` / `event_inactive` with their messages |
| POST | `/:id/offer/confirm`, `/:id/offer/decline` | user + `checkRegistrationAllowed` | own registration (`findUserRegistration`) → `confirmOffer` / `declineOffer` (B-15); `{ success: true, status }` / `{ success: true }`; 404 „Keine Anmeldung gefunden.“, 409 „Das Angebot ist nicht mehr gültig.“ (expired, not offered) |
| DELETE | `/:id/register` | user | `unregisterUserFromEvent`: 400 "Abmelden ist nicht mehr möglich. Wende dich an einen Admin." once the `unregisterDeadline` has passed (W-03); otherwise deletes the own registration, removes role/channel access if it was accepted, promotes the waitlist, refreshes announcements |
| GET | `/:id/my-registration` | user | own registration (a waitlisted one also `waitlistPosition: { position, total }`, W-05; only the own place, never other members' times), or only `{ registered: true, asGuest: true, id, status, checkedIn, checkedInAt }` of the inviting registration when the user is a guest — status and id of that registration (an accepted one first when they are the guest of two), check-in of the guest (#110); never its `formAnswers` or guest list, or `{ registered: false }` |
| GET | `/:id/participants` | user | first 20 accepted participants `{ displayName, avatar }` + `total`; `bench` = tentative registrations (B-17), oldest „Vielleicht“ first, `{ displayName, avatar }` plus `preferredSlotId` on slot events (`loadBench`, no ids, times or answers); slot events also get `slots` (line-up with members) and `waitlist` |
| POST | `/:id/checkin` | user + `checkinLimiter` (10 failed attempts / 15 min per member, also in mock mode → 429 "Zu viele Check-in-Versuche …") | body `{ code }`; requires `checkinEnabled` + matching `checkinCode` + own accepted registration; sets `checkedIn`, `checkedInAt` through `checkInMember` (`utils/checkin.js`, shared with the Discord button of B-07; no time window here); a repeat answers `alreadyCheckedIn: true` |
| GET | `/:id/comments` | user | comments of the event, sorted by `createdAt` ascending, incl. `source`, `discordMessageId`, `editedAt` (B-16); 404 „Event nicht gefunden“ for an unknown or deleted event (`requireExistingEvent`, reads `res.locals.event` from `router.param`) |
| POST | `/:id/comments` | user | only on an existing event (404 otherwise); body `{ text (≤1000), replyTo }`; stores `source: 'web'` and mirrors the comment into the event's Discord thread (`mirrorCommentToThread`, fire and forget, B-16); 403 „Das Event ist beendet, Kommentare sind geschlossen.“ once the event is over (#169) |
| DELETE | `/:id/comments/:commentId` | owner or `comments.moderate` (includes admins) | Moderation records event and comment IDs in the audit log. 404 „Kommentar nicht gefunden.“ unless the comment belongs to `:id`; deletes one comment and, when it has a `discordMessageId`, its Discord message (`deleteMirroredMessage`, fire and forget, B-16) |

Related: `POST /api/events/:id/ask` (the event assistant, SSE stream) lives in `routes/eventAsk.js`, mounted before this router; see [api-index](../reference/api-index.md).

## Where in code

grep `router.(get|post|put|delete)\('` in `routes/events.js`; handler order matters (see gotchas).

## Imported private events

`isHiddenEvent` recognizes `private`, `isPrivate`, `hidden` and `visibility: 'private'` on a stored event. An explicit flag takes precedence over an active status or an old preview approval. Member lists, series, direct links, participant and comment routes, QR codes, live updates and published reports check access before returning content or matching an ETag. Conflict warnings omit titles of private bookings. An administrator can still inspect the event. An event assignment still grants the corresponding management actions through the management API.

## Gotchas

- **Route order:** `/series/:seriesId` and `/form-options` are declared BEFORE `/:id`; new static paths must also go above `/:id`, otherwise `/:id` swallows them.
- Every handler builds event answers with `toPublicEvent` (`utils/eventUtils.js`), which drops `checkinCode`.
- `router.param('id')` loads the event once more before each `/:id` handler; unknown ids pass through, so handlers keep their own "not found" answers. `cancelled` events stay readable by id. The frontend's `?status=all` query is ignored by `GET /:id`.
- Comment avatars: `session.user.avatar` is already a complete URL → `POST /:id/comments` stores it as is (`avatarUrlOf`); `GET /:id/comments` unwraps URLs that older versions stored wrapped into a second one (`repairAvatarUrl`, `utils/avatar.js`). The stored documents are not rewritten.
- Participant counts include accepted guests (`1 + guests.length`) — keep that rule when adding counters.
