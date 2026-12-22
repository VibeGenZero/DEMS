# Games and SDK verification plan

1. Check 4.042–044 against the host, permission scanner, package review and Studio tests. Exercise disabled access, stale uploads, failed providers, safe mode and legacy manifests. Inspect the example plugin and registered surfaces.
2. Run the existing game finder and Discord mock suites for 4.045. Add dashboard and browser tests around legacy templates, public artwork, keyboard filtering, occupancy and membership.
3. Exercise 4.046 with local midnight, overlapping windows, daylight-saving gaps, mutual consent and a fresh plugin instance over the same store. Verify skip and stop via the browser.
4. For 4.047 compare direct and proposed drafts, concurrent saves, disabled handoffs, source permissions and linked activity counts. Inspect the resulting event and roster.
5. For 4.067–070 start with deterministic plugin tests. Implement the smallest SDK additions needed for confirmed teams, corrections and a shared scheduler. Exercise active and disabled routes, account erasure, duplicate delivery, scoped moderation, corrections and independent activation.
6. Run package checks and Playwright flows against a disposable mock database with keyboard navigation at 375 and 1440 pixels in light and dark modes. Regenerate the wiki graph and include these suites in the repository-wide verification.
