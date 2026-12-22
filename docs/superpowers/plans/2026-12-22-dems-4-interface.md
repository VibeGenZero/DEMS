# DEMS 4.0 interface implementation and review

See the [interface design](../specs/2026-12-22-dems-4-interface-design.md).

1. Capture the current application with isolated member and administrator fixtures. Map existing navigation links, commands, plugin contributions, disclosures, return controls, page headers, tabs and surfaces.
2. Write regression cases for the header, overflow, focus return, destination selection, sidebar and mobile equivalents. Preserve the existing router, badge updates and session gates.
3. Exercise published and draft custom themes with the MiniPage, explicit overrides and standard recovery. Check live changes through local Chromium.
4. Test fine-pointer interaction, exit, motion opt-out and opening an event. Keep the movement bounded and avoid layout work per pointer event.
5. Apply shared control and layout rules across public sections, member pages, settings, management, plugins, editors and narrow views. Revisit typography, spacing, focus and contrast in each scheme.
6. Verify the resulting layouts at phone, tablet and desktop widths with ordinary and long labels, and review the appearance of the actual rendered views. Check plugin permissions and CSS isolation. Refresh wiki references, run the full Node and Chromium suites, and record any limitations with the review.
