---
id: community
title: Community profiles, directory, contacts, groups and posts
type: module
tags: [community, profile, directory, consent, contacts, groups, posts]
sources: [routes/communityProfile.js, routes/adminCommunity.js, utils/communityProfile.js, utils/profileSummary.js, utils/memberDirectory.js, public/js/pages/community-profile.js, public/js/pages/community-api.js, public/js/pages/member-card.js, public/js/pages/directory.js, test/communityProfile.test.js, test/communityView.test.js, e2e/communityState.spec.js, routes/community.js, utils/communityPosts.js, utils/postInteractions.js, public/js/pages/community.js, public/js/pages/community-editor.js, public/js/pages/community-widget.js, test/communityPosts.test.js, test/communityNewsView.test.js, e2e/communityPostsState.spec.js, routes/communityGroups.js, utils/communityContacts.js, utils/contactStore.js, utils/communityGroups.js, utils/groupInvitations.js, public/js/pages/groups.js, test/communityGroups.test.js, utils/newsMirror.js]
part_of: [architecture]
depends_on: [routes-user, middleware, data-layer, site-editor]
see_also: [frontend-app, api-index, data-model]
---
# Community profiles and member directory

> TL;DR: Members edit their own profile and choose which fields to share. Directory participation needs both an installation-wide switch and personal consent. Profile pages and searches use a server-side allow-list separate from the admin member overview. Editors publish role-filtered news independently of the release history.

## Profile editor

- `GET /api/user/profile` still computes the member's statistics, history, upcoming events and badges. `utils/profileSummary.js` is also the source of earned badge checks for the editor and other members. The `community` field includes the private editing model.
- `PUT /api/user/profile` accepts a partial update of the current member's [community profile](../concepts/data-model.md#memberprofiles-and-directorysettings). Description and play times have 600 and 180 characters respectively. Games, interests and platforms accept up to 20 entries of 48 characters each. Select up to six earned badges. The store is independent of notification settings, calendar links and login refreshes.
- `GET /api/user/profile/banners` lists released banners by ID and alt text. A save rechecks the selected image while holding the same lock as media removal. The optional Spielersuche integration reads gamertags from the active plugin only when its own `showTags` flag permits it. The core never stores a copy.
- `POST /api/user/profile/preview` validates the unsaved draft and returns the same member-facing card as the directory. The projection deliberately omits statistics, history, usernames, registration details and internal IDs. The owner chooses each disclosure independently under „Profil bearbeiten“.
- `memberInterests(userId)` exposes only interests marked `members` to suggestions. Missing fields are private.

## Optional directory

Administrators enable discovery under `#directory` with `PUT /api/admin/directory` and `{ enabled }` (audit action `UPDATE_DIRECTORY`). Members opt in under `#profile` and can withdraw directly on the directory page, even while the installation switch is off. Rejoining creates a fresh link.

- `GET /api/user/directory` accepts `q` (name, games and interests), `interest`, `platform` and `page`. It filters projected fields, sorts by display name and opaque public ID and returns up to 24 matches with `enabled`, `joined`, `members`, `page` and `hasMore`. The visitor is omitted from the results.
- `GET /api/user/directory/:publicId` answers 404 for withdrawn, disabled or unknown profiles, even to administrators. Shared events require both members to opt in and share them. Only visible active events with two accepted, non-private personal registrations qualify. Both people must still satisfy role and prior attendance requirements. The response includes only event ID, title and start.
- `#directory` clears the results on navigation and session changes. Late responses are ignored after a change of identity or permissions. This directory is separate from the administrator's `#members` view and the invitation picker.

## Contacts and groups

`#directory` handles contacts separately from invitations to events. Both members must opt into the directory and enable contacts. Each pair has a single stored relationship. Only the recipient accepts or declines. The sender can cancel a pending request, either participant can remove a confirmed contact. The server allows ten requests per hour and enforces a 24-hour pause after a relationship ends. Withdrawal clears open and confirmed relationships in the same batch as the profile change. Search uses only member-wide fields. Direct profiles additionally allow `contacts` fields for currently confirmed contacts. `confirmedContactIds(userId)` is the server-side helper for checking this consent.

`#groups` lists only the viewer's groups and pending invitations. A lead invites confirmed contacts who allow invitations. The group page `#groups/<uuid>` exposes the internal roster and description to members only. A handover cancels outstanding invitations. A lead can leave after a handover or dissolve a group with no other members. If the account itself is deleted, the longest-standing remaining member takes over automatically. An empty group is removed. Group leads never gain event or system privileges.

`groupInvitations.js` checks active status, privacy, deadlines, roles, prior attendance, existing registrations and guest places, capacity and slots for each person. The leader's options, individual recipients and displayed invitations all use the current compound requirements. A full event shows a waitlist hint. Only a link to the regular individual registration page is issued. Group invitations never occupy places. The API rechecks eligibility when displaying the invitation and ties each invitation to one membership ID. The contact and group notifications use `notifyMember` with the recipient's community delivery preferences.

## Community posts

`#community` shows the signed-in member's feed. `#community/<uuid>` loads one post and its current interactions. The dashboard widget loads the feed afresh, using the dashboard abort signal. A change of viewer or permissions invalidates replies. Neither route touches the release notes or the privacy dialog.

`#community/editor`, reached through „Redaktion“, uses `news.edit`. Editors choose a released banner or gallery image, category, visibility, notification and confirmation settings. `scope: public` requires a separate short summary and releases that summary, image, publication timestamp, title and category through `publicNewsCards(limit)`. Full Markdown and interactions always require a login. `scope: roles` requires one selected Discord role on every reader request, including for admins. Editors see only an aggregate confirmation count for versions within their own audience.

- `savePost` serializes changes by post ID, verifies the expected integer version and checks image visibility under the media lock. HTTP 409 keeps the author’s local text. Publication and withdrawal increment the editorial version. The editor uses `parseLocalDateTime` in the server time zone for scheduled posts and rejects nonexistent local times.
- `startPostScheduler` runs after bot startup and every minute. A feed, detail or MiniPage read at the deadline also resolves due entries. The guarded `scheduled` → `published` transition retains the planned version. Concurrent reads produce one audit entry and one publication callback.
- [Discord news delivery](../concepts/discord-integration.md#templates-public-schedules-and-news) requires an explicitly selected public text channel and `discordApproved`. The editor shows a send-free preview, status, preserved message ID and safe retry.
- `onPostPublished(listener)` returns an unsubscribe function. The async listener receives a cloned `{ type, post, previous }` after the durable write. Types are `published`, `scheduled` (became live), `updated` and `withdrawn`. Delivery state belongs in a separate collection. Callbacks run inside the per-post lock and cannot recursively edit that post.
- Optional inbox notices use `notifyMember` with the post ID and version. A generic message avoids exposing restricted titles after revocation. Detail links recheck eligibility. Only the explicit confirm button writes an acknowledgement. Every interaction belongs to the current post version. Removing another member's comment requires `comments.moderate` and writes an audit entry.
