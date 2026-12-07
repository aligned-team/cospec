# Dependencies

## Blocked by

None.

## Soft-blocked by

None.

## Shipped prerequisites

`harness-write-safety` (archived 2026-12-06, in this base) provides the cleanup
decision (`cleanupBlocked`), link containment (`assertInsideProject`), errno
isolation of every removal and strip, the BOM/CRLF normaliser
(`normalizeEquivalent`) and the `openspec/AGENTS.md` leftover this change builds
on. No active change provides anything this one consumes.
