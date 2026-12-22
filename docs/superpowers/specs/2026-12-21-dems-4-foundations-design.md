# DEMS 4.0 foundations

## Scope

The first increment gives members control over the interface and makes it possible to publish a welcome page to a chosen audience. It also exposes the read model for a personal dashboard and the storage API for an in-app inbox. Existing installations start with the classic menu, comfortable density, system motion preference and the existing login.

## Interaction

- Store density, motion, and the optional desktop sidebar locally. Keep a single set of navigation links for the desktop and classic layouts. Event and poll details highlight their parent link. Responsive layouts retain touch targets, accessible labels and focus indicators.
- Distinguish an empty list from a loading list or a failed request. The admin event table keeps its search and sorting on retry. Field errors keep the entered values and move focus to the first invalid field.
- Show a published welcome page next to the login on desktop and below it on mobile. Show the authorized member version above the events list. Setup, consent, maintenance, OAuth return destinations and the existing events API keep their existing responsibilities.

## Boundaries

Discord administration stays independent from delegated rights. A delegated editor may use the MiniPage editor API. Each successful edit advances one draft revision. Published snapshots remain immutable. The guest endpoint can return only public blocks from a public publication. The member endpoint checks positive guild membership before adding private content. Responses omit role restrictions and author metadata. Public text is escaped and only explicit HTTPS imprint and community invitation links are accepted.

Dashboard entries come from participations, active events, polls and votes belonging to the caller or visible to them. The week follows the configured time zone. Every notification has a stable delivery id. A read or delete operation checks all requested ids before writing. Deletion retains only a delivery marker until account deletion or reset. Member-specific responses are private and uncached.

## Deployment and next increments

The existing single-process server serializes same-key writes. The services use the document store and introduce no dependency or migration. A graphical site editor, media uploads, dashboard screen, inbox bell and notification producers are separate increments. Release numbering, publication and deployment stay with the release workflow.
