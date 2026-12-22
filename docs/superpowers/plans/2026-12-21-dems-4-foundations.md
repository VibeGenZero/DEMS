# DEMS 4.0 foundations implementation plan

See the [design](../specs/2026-12-21-dems-4-foundations-design.md) for the interface defaults and authorization boundaries.

## Independent work

1. **4.001** Test blocked storage, initial paint, live density changes, reduced movement and animation completion. Update tokens, profile controls and the styleguide. Cover keyboard and mobile behavior in `e2e/appearance.spec.js`.
2. **4.002** Exercise role grants, missing assignments and revocation. Centralize the permission catalogue and middleware. Return only the session user's own effective keys.
3. **4.008** Test the exact expiry of offers and local day boundaries. Assemble confirmed events and actionable tasks in `utils/dashboard.js`. Check the authenticated API with separate personas.
4. **4.011** Exercise retries, ties, concurrent writes, owner checks and deletion before wiring the inbox router. Include deletion markers in account and reset tests.

## Dependent work

5. **4.003** Use the appearance controls and the existing links to implement the desktop sidebar. Verify plugin activation, active parents, saved choices and legacy links.
6. **4.006** Reuse the component library in the admin event table and event form. Exercise loading, retry, sorting and validation at both densities.
7. **4.014** Use the permission guard on every editor operation. Exercise parallel writes, publication, withdrawal, restoration and auditing against a temporary store.
8. **4.015** Project the published page separately for guests and members. Test disclosure boundaries with raw JSON, then verify the login redirect, logout and the classic fallback in the browser.

## Integrated checks

Run `npm run wiki`, `npm run wiki:check`, `git diff --check`, `npm test` and `npm run test:e2e`. Use the mock Discord personas and the isolated test databases. Confirm that read-only endpoints reject unauthorized access and that a rejected mutation leaves stored state unchanged.
