# DEMS 4.0 navigation, roles and MiniPage implementation plan

See the [design](../specs/2026-12-21-dems-4-editor-design.md) for user flows and access boundaries.

## Parallel work

1. **4.004** Exercise mobile registration, final form controls, safe areas and keyboard focus. Derive the mobile menu from existing navigation and verify rotation and Back.
2. **4.007** Test grants, revocation, templates, validation and concurrent writes. Protect the versioned role endpoint and connect the editor in System. Verify admin separation, audit entries and stale writes with mock users.
3. **4.009** Cover the personal dashboard, expiry, retry and deep links. Link to the existing event and poll actions. Check desktop navigation with all new links and plugin destinations.
4. **4.016** Reject bogus and oversized input. Store compressed media and previews together. Test access to both variants and reference protection during draft save, publication, restore and removal.

## Integration

5. **4.017** Cover draft history and failed saves. Add the page editor, protected media picker and shared preview. Publish with an admin and verify each transition from a separate guest browser.
6. Regenerate the wiki. Run the node suites and Playwright projects against isolated mock stores. Check both themes, mobile and desktop widths and the navigation marker after resizing.
