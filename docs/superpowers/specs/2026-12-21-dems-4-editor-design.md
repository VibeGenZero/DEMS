# DEMS 4.0 navigation, roles and MiniPage editing

## Member experience

Keep existing event and poll links intact. A signed-in member can open Start to see their next event, the week ahead and outstanding actions. The event list stays the default after sign-in. On phones, Start, Events, Search and More stay within reach. More derives the available links from the signed-in navigation, including plugin destinations. Account for the registration bar, on-screen keyboard and safe-area insets.

## Access

System administrators can copy role templates and combine grants associated with Discord role IDs. Only an administrator can save this matrix. The configured administrator role remains separate. A stale write preserves the local input and requests an explicit reload. Changing a mapping affects the permissions calculated by the server, without writing to Discord.

## Editorial workflow

An administrator or a member with `site.edit` can open Website. The editor uses the same block renderer as the live page. A block keeps its identity when moved. A duplicate receives a new identity. Local undo history survives a save. Saving, publishing, restoring a version into the draft and returning to the classic login are distinct actions. Loss of connectivity and stale writes preserve input.

The library accepts bounded raster images and a required text alternative. Sharp decodes the first frame and re-encodes a static WebP and a thumbnail. The database atomically stores metadata and both images. New images start private. Releasing an image gives anyone with the URL access to both sizes. All published references must point to released assets. Draft, live and historical references prevent deletion. The application protects reference checks and page writes with the same single-process lock.

## Compatibility

Existing banner URLs and page modes keep their behavior. The new collections are initially empty. No data migration is needed. The dashboard preference, advanced blocks, live event data, templates and inbox delivery have separate tickets.
