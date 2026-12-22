# Optional plugins and verification

1. Read the provider's [Get Streams](https://dev.twitch.tv/docs/api/reference/streams) and [rate limits](https://dev.twitch.tv/docs/api/guide/). Exercise validated response sizes, timeouts, shared requests, quotas and permission gates before wiring the adapters.
2. Expose read-only status methods only to the corresponding enabled official plugins. Validate both SDK metadata and the Studio guide. Verify opt-in server and stream widgets, external link safety, recipient idempotency and deactivation.
3. Exercise the ticket state machine from the website and Discord doubles. Register the bridge, private command and guarded team signal. Use a fresh role check, source identifiers, bounded submissions, private retention and explicit German warnings on transport failure.
4. Verify persona APIs, mock activation cycles, protected-channel refusal and role revocation. Check keyboard interaction, theme and width combinations in Chromium. Regenerate and validate the wiki. Do not send live Discord or Twitch requests.
