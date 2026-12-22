# Community app, device access and release acceptance

Covers 4.051–4.053 and 4.056–4.060. Live occupancy and startup are described in [the performance design](2026-12-22-dems-4-live.md).

## Installation and privacy

Keep login, events, registration and the inbox usable in a normal tab. A public manifest identifies the instance with its name and a suitable published symbol. Its scope stays on the instance. The install control depends on browser support and an explicit action. Offer a waiting worker to the user so that installing an update cannot discard an unsaved form.

A small public fallback works without the network. The worker knows six asset paths. It never writes API data, session cookies, member pages or token-bearing URLs to Cache Storage. A second, independent choice in the profile stores up to 30 personal dates for six hours at most, bounded by the login lifetime. Only the title without links, start, end and personal status remain. The local view displays its retrieval time and offers no mutations. A random non-authenticating marker isolates successive logins. Opt-out, logout, a different marker, malformed data or expiry removes the copy. A disconnected device can learn about remote revocation only after reconnecting.

## Notification and session lifecycle

Push is opt-in per browser. Request permission only after a click. Reject unsupported endpoint shapes and disable delivery without valid operator configuration. The mock transport performs no external calls. Queue unread notifications for eligible device grants, respect quiet periods and recheck current consent, access and the target before use. Claim each attempt before delivery. A neutral lock-screen notification resolves its destination again on click. An unavailable recipient or expired grant reveals no message body.

Expose only revocable references to the account owner. Keep revocation, session renewal and device-grant changes serialized. A stale request cannot revive an ended session. The active application ends live refresh, clears local projections and leaves protected pages when it detects revocation. A failed network request alone cannot establish that the account changed.

## Shared text and compatibility

Use German catalog entries for navigation, shared status messages and the first dashboard flow. Keep existing API errors, stored content and date formats compatible. Insert parameters as text or escape them at the HTML boundary. Test missing keys and parameter handling independently of the browser.

## Upgrade and release gate

Exercise fresh storage, two starts from the same 3.10 data, a prepared recovery and a failed recovery on SQLite and PostgreSQL. Preserve IDs, roles, privacy acceptance, waitlist state, plugin settings, media and the classic login default. No schema conversion is needed for additional optional documents. Compare the candidate with a separate trusted 3.10.0 server using a generated SQLite database and a working copy.

The release matrix combines six access levels, three viewport widths and two themes. Protect public HTML and JSON independently of navigation controls. Check the focus target, fixed bars, keyboard access, degraded services and access denial. Draft release metadata stays separate from the live version until the release owner approves the dated entry. The normal merge workflow owns publishing.
