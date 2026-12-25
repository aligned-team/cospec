# Proposal

## Why

A run of cospec or OpenSpec from inside this repository on a terminal records
first-run notices in `~/.config/openspec/config.json`: cospec writes
`completionTipSeen`, and the mise-pinned OpenSpec 1.17.0 also writes
`telemetry.noticeSeen` and an anonymous id. Setup here is scoped to the
repository, so neither should write there for a first-run notice.

## What Changes

- `mise.toml` `[env]` sets `OPENSPEC_NO_COMPLETIONS = "1"` and
  `OPENSPEC_TELEMETRY = "0"`, with one comment that says why. cospec honours the
  `OPENSPEC_` spelling, so one pair covers both tools.
- The shared test preload (`apps/cli/test/fixtures/isolate-machine-state.ts`)
  deletes `OPENSPEC_TELEMETRY`, so no test sees the repository's value. It
  already assigns `OPENSPEC_NO_COMPLETIONS`. A new row in
  `support-machine-isolation.test.ts` pins both.
- `.agents/shared.md` states the rule under "Home-scoped writes", then
  `mise run agents:sync`.

## Impact

- `mise.toml`, the test preload, two unit tests (the new row, and its spawn
  count in `compile-autoload-flags.test.ts`), `.agents/shared.md`, `CLAUDE.md`,
  `AGENTS.md`.
- Every mise task, hook, `mise exec` and CI job in this repository gets the two
  variables.
- No product source, default or published docs change.
- The pair does not stop every write: `openspec init` and `openspec update` run
  directly still write the global config through a profile migration that no
  switch stops.
