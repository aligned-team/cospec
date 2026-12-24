# Proposal

## Why

`cospec sync-specs` reads a schema that resolves nowhere as a schema with no
specs artifact. It exits 0 with `Nothing to sync`, while `validate`, `status`
and `archive` refuse the same change. A missing or unusable `.openspec.yaml`
gets the same answer, with an empty schema name (issue 142).

`cospec archive --no-validate` shares the misreading and loses data. It passes
`--skip-specs` for such a change, moves it, exits 0, and its delta specs never
reach the main specs. `openspec archive -y --no-validate` merges them.

## What Changes

- Only a cospec type is known to have no specs artifact. Every other schema name
  may carry delta specs.
- `sync-specs` on a schema that resolves nowhere, or on an `.openspec.yaml` that
  names none, is refused by archive's revalidation: the report `archive` and
  `validate` give, exit 1, nothing written.
- The `fix` of a `sync-specs` validation refusal no longer names
  `--no-validate`, a flag `sync-specs` does not have.
- `archive --no-validate` merges the deltas of such a change as the binary does,
  and the scenario-preservation gate and the spot-check run for it.
- A cospec type with no specs artifact (`chore`, `docs`, ...) still reports
  nothing to sync. A schema whose `schema.yaml` is broken is still merged, as
  archive and the binary merge it.

## Capabilities

### New Capabilities

### Modified Capabilities

- `spec-sync`: an unresolved schema and a broken `schema.yaml` are unspecified
  for `sync-specs`.
- `archive-integrity`: the skip reason for an unresolved schema is unspecified.

## Impact

- `apps/cli/src/core/rules/type-facts.ts` (one shared helper),
  `apps/cli/src/commands/sync-specs.ts`, `apps/cli/src/commands/archive.ts`,
  `apps/cli/src/core/archive-output.ts`.
- `--json`: the newly refused `sync-specs` runs print the failure document with
  no `skipReason`. `archive --no-validate` on an unresolved schema reports
  counts in `specs`, or `specsSkipReason: "no-deltas"`, never `"schema"`.
- `apps/docs/reference/commands.md`, `apps/docs/concepts/apply-and-archive.md`,
  `docs/apply-archive.md`.
- Out of scope: making `spec-driven` resolve in the standalone binary (issue
  141).

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
