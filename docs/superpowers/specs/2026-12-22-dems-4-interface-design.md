# DEMS 4.0 interface review

The member's main jobs are to find the next event, decide whether to join, and respond to updates. Hosts also need fast entry to publication and management. The same surfaces serve communities with their own logos, colour choices and plugins.

## Visual language

Keep the existing six anchors. Night #0a0a0f, panel #16161f, mist #f2f3f5, paper #ffffff, action violet #7c3aed, dark-scheme link #a78bfa. Resolve them through the current runtime tokens and keep custom themes, density and contrast controls working. Use Space Grotesk for the brand, Inter for titles, labels and reading, tabular numerals for time and capacity. Reserve colour for intent, focus, selection, registration and attendance. A restrained border and a quiet surface distinguish a control. Give the primary action one clear place per task. Share a small set of heights, radius steps, focus rings and spacings. Back links are always recognisable buttons with a left arrow. Disclosure rows use the same end-aligned, rotating chevron and a generous interactive region. Reading links inside prose remain links.

## Layout

Align the brand and page title to a stable left edge. Keep event discovery and participation the centre of the composition. At desktop width the compact top bar and optional sidebar share one set of navigable destinations. Handheld screens retain the bottom shortcuts and a complete menu. Group by purpose and permission. Menu content can scroll without the page behind moving. Preserve active states, reminders, unread markers, deep links, editor guards and plugin updates.

```text
[Community]    Start   Events   Abstimmungen    Mehr v      [Search] [Inbox] [Account v]
---------------------------------------------------------------------------------------
[Back]   Page title                                                   [Primary action]
         Context or range                              [View switcher] [Filter control]
         [Date | event banner]     [Date | event banner]     [Date | event banner]
         [Status and places]       [Status and places]       [Status and places]

[Community]                                  [Search] [Inbox] [Menu]
[Date]    Event name                                      [Artwork]
          Time, registration and capacity
[Start]          [Events]            [Search]                 [More]
```

On pointer devices an event surface lifts and angles slightly toward the pointer, with a quiet highlight that follows it. Never move controls out from under the pointer. Touch, keyboard and reduced motion get stable geometry. Reset on exit, interrupted input, changed preferences and view changes. Keep the existing opening and return animations.

## Review against the brief

Shrinking type or hiding icons alone left the header packed, particularly for people who manage a website and use extensions. Group the less frequent destinations and use the account as a real control. A uniform grid of decorated panels would make a busy event calendar harder to scan. Use dates, content hierarchy and spacing to organise it. Group settings, editorial tools and community lists around their actual actions, with shared treatments for the same operation. Keep the visual emphasis on the event, including the requested subtle pointer response.

Custom Design must also reach the public MiniPage, member view and corresponding editor preview. Make inherited appearance straightforward, preserve a deliberate page style, and keep the standard recovery mode. Retain the existing CSS safety boundaries, server-side visibility decisions and local assets. Check both schemes on real rendered content with the editor, optional plugins and long names.
