# DEMS 4.0 community and administration

## Public and member content

Compose a start page from typed, versioned blocks. Store editorial settings separately from data fetched while rendering. A guest receives only enabled public blocks and a deliberately narrow projection of current events or published stories. Event previews default to off, banners require a separate release and the public countdown has a single time boundary. Page invalidations contain no event or account data. A person assigned only the design task works with sample content and can change only the theme. The classic login and the standard design remain recovery options.

People choose which interests, profile details and contact options are visible. A relationship requires mutual acceptance. Joining a group and responding to a group invitation never register someone for an event. In-app notifications, delivery preferences and account deletion cover the new records. The command palette uses the same visibility checks as the navigation. It drops responses for earlier users and queries.

## Events and team workflows

Preserve old links and registration behavior while exposing saved filters, discovery, calendar conflicts, program details and QR access. A co-organizer is scoped to the assigned event and task. The event editor, team lists, entry checks and management shortcuts each verify their own action. Editors can review submissions before publication. Staff permissions are recalculated from authorized roles. Member navigation omits management when the account has no task.

The management dashboard groups tasks into overview, events, community, website, Discord, extensions and system. Keep admin-only settings, audit, plugin installation and data recovery behind the existing admin router. On loss of access invalidate loaded data, including plugin state. Reports use the same permission checks on direct visits and range changes.

## Transfer and recovery

Separate a small, versioned settings file from full, private disaster recovery. Settings previews apply the existing validators, check target Discord channels, and bind a diff to one configuration revision and operator. The reset password is required before writing. Audits contain key names only.

For recovery, take a single logical snapshot of the document store and its referenced immutable banner files. Metadata includes source store, version, counts and an integrity digest. Administrators can schedule a local copy, test restoring a specific snapshot, and schedule an explicitly confirmed recovery while logins and registrations are paused. No arbitrary path or command is accepted. Restore at cold start with no bot, HTTP server or scheduler active. Check integrity and compatibility, rehearse in isolation and retain a verified copy of the active store before replacing data in one database transaction. Active sessions are invalidated. Preserve maintenance mode through restart so that an administrator can check the result and, if necessary, select the rollback copy.
