# SDK 1.3 implementation plan

1. Exercise missing settings, upgrades, false, zero, secrets and category validation in the host tests. Enforce the checks on boot, save, reset and activation.
2. Share Discord setup between admin settings and the slash command. Cover partial failures, ownership, permissions and manual choices with mock guilds.
3. Add the category selector and required field hints, refresh the lists on save and exercise the flow with the isolated mock server.
4. Test menu indices, roster limits, Spotlight and closure, then render the new Discord payloads from the shared provider.
5. Update SDK types, the guide and the wiki. Run the server and browser suites.
