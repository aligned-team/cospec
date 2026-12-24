# Spec Delta

## MODIFIED Requirements

### Requirement: Sync-specs reports what it changed

In text mode `cospec sync-specs` SHALL print one line per main-spec file it
wrote or deleted, then a summary with the binary's applied totals, saying so and
writing nothing when the binary reported the specs already in sync. The binary's
merge warnings SHALL be relayed, respelled. `--store` SHALL be accepted, syncing
the selected store's specs. Under `--json` it SHALL print one document,
`{change, type, synced, totals, files: {written, deleted}, warnings, root}` on
success.

#### Scenario: An already-synced change writes nothing

- **WHEN** `cospec sync-specs` runs a second time on the same change
- **THEN** it reports the specs already in sync, writes no file, and exits 0

#### Scenario: A change with no delta specs has nothing to sync

- **WHEN** `cospec sync-specs` runs on a `chore` change
- **THEN** it prints that the `chore` schema has no specs artifact, spawns
  nothing, and exits 0

#### Scenario: A delta in a file the merge never reads is refused

- **WHEN** `cospec sync-specs` runs on a `feat` change whose only
  `## ADDED Requirements` sits in `specs/spec.md`, `specs/widgets.md` or
  `specs/widgets/notes.md`
- **THEN** it prints the revalidation report `cospec archive` prints for the
  same change, exits 1, and writes nothing

#### Scenario: A schema with no specs artifact has nothing to sync

- **WHEN** the change's schema is a cospec type with no specs artifact
- **THEN** it prints that there is nothing to sync and why, runs nothing, and
  exits 0

#### Scenario: No delta specs are revalidated before nothing is synced

- **WHEN** the change has no delta specs or declares `skip_specs: true`
- **THEN** it first runs archive's revalidation and refuses what it refuses, so
  a delta in a file the merge never reads (a `spec.md` at the root of the
  change's `specs/`, a `specs/<capability>.md`, a note beside a capability's
  `spec.md`) is refused as archive refuses it, and otherwise prints that there
  is nothing to sync and why, runs no merge, and exits 0

#### Scenario: A JSON refusal is one status document

- **WHEN** `cospec sync-specs --json` refuses
- **THEN** stdout is
  `{change, synced: false, status: [{severity, code, message, fix?}]}` with the
  binary's diagnostic code for a scratch-run refusal or the code archive's
  document uses for a pre-merge refusal, and the exit code is 1

#### Scenario: A schema that resolves nowhere is refused

- **WHEN** `cospec sync-specs` runs on a change whose schema resolves nowhere,
  or whose `.openspec.yaml` is missing or does not parse, with or without
  `skip_specs: true`
- **THEN** it prints the revalidation report `cospec archive` prints for the
  same change, exits 1, spawns nothing and writes nothing, and under `--json`
  the failure document carries no `skipReason` and a `fix` that does not name
  `--no-validate`

#### Scenario: A broken schema.yaml is synced as archive merges it

- **WHEN** `cospec sync-specs` runs on a change whose schema resolves to a
  `schema.yaml` that does not parse or cannot be read
- **THEN** it exits 0, and the main specs equal what
  `openspec archive <change> -y` writes on a copy
