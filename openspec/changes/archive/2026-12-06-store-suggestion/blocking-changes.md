# Dependencies

## Blocked by

None.

## Soft-blocked by

None.

## Shipped providers

This change builds on `openspec-1-17-pin`, archived on 2026-12-05. That change
moved the wrapped binary to 1.17.0, the release whose resolver carries the store
suggestion that this change ports and tests against. The native resolver this
change extends (`core/root.ts`, `RootSelectionError`, `rootSelectionDocument`)
and its differential matrix come from the archived `root-resolution-parity`
work. No active change provides anything this one consumes. The other changes of
the 1.17.0 round (`spec-parsing-1-17`, `zsh-zdotdir`,
`installer-and-update-check`, `harness-write-safety`,
`edit-aware-leftover-cleanup`) touch neither root selection nor git.
