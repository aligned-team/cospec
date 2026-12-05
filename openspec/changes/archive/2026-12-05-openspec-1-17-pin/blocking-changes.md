# Dependencies

## Blocked by

None.

## Soft-blocked by

None.

## Shipped providers

This change moves the pin that the archived `openspec-1-15-parity` set (1.15.0).
The reachability gate, `parity-pending.yaml` and `exceptions.yaml` come from
`parity-definition`. The canon port ledger comes from `canon-workflow-parity`.
The remedy allowlist, its enumeration test and the `SCHEMA_LINES` relay are
already on `main`. No active change provides anything this one consumes. The
other changes of the 1.17.0 round (`spec-parsing-1-17`, `store-suggestion`,
`zsh-zdotdir`, `installer-and-update-check`, `harness-write-safety`,
`edit-aware-leftover-cleanup`) stack on this one's pin.
