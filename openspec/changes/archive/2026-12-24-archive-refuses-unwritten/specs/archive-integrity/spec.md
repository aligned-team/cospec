# Spec Delta

## ADDED Requirements

### Requirement: Required-artifact archive gate

`cospec archive` SHALL refuse, with exit 1 and before the tasks gate, a stamped
cospec-typed change missing an artifact its type requires at that version. It
SHALL name every missing file and move nothing. The set SHALL be the one
`cospec apply` computes, skip-specs included. `--force-incomplete` SHALL lift
this gate. A missing `verification.md` alone SHALL be left to
`archive/verification-incomplete`. While that gate would refuse, neither this
refusal nor the tasks gate's SHALL offer the flag.

#### Scenario: An unwritten change is refused and nothing moves

- **WHEN** `cospec archive tidy` runs on a stamped `chore` with no artifact
  written
- **THEN** it exits 1, names `proposal.md`, `blocking-changes.md` and
  `tasks.md`, and the change stays where it is

#### Scenario: A single missing artifact is named

- **WHEN** a stamped change has every required artifact but one, such as
  `design.md` on a `refactor`
- **THEN** archive exits 1 and names that file only

#### Scenario: Force-incomplete lifts it but not the ledger gate

- **WHEN** `--force-incomplete` is passed for a change with missing artifacts
- **THEN** this gate does not refuse, and a change whose enforced
  `verification.md` is absent is still refused by
  `archive/verification-incomplete`

#### Scenario: An unresolved ledger withdraws the force offer

- **WHEN** a change whose enforced `verification.md` is absent or unresolved is
  refused for a missing artifact or an incomplete task
- **THEN** the text and the `--json` `fix` do not offer `--force-incomplete`,
  and say it does not lift `verification.md`

#### Scenario: Yes and no-validate do not lift it

- **WHEN** `cospec archive` runs with `--yes`, `--no-validate` or both on a
  change with missing artifacts
- **THEN** it is refused, and the `--no-validate` banner names this gate

#### Scenario: Skipped specs are not owed

- **WHEN** a `feat` that lacks only `specs/` declares `skip_specs: true` or is
  archived with `--skip-specs`
- **THEN** this gate passes

#### Scenario: A grandfathered version owes its own set

- **WHEN** a `fix` stamped version 1 has every artifact of its version and no
  `verification.md`
- **THEN** it archives, and the same change without `tasks.md` is refused
  without the ledger being named

#### Scenario: An unstamped change is not held to the gate

- **WHEN** a change carries neither `x-cospec-schema-version` nor
  `schemaVersion`
- **THEN** this gate does not run

#### Scenario: A schema cospec does not type is not held to it

- **WHEN** a change uses a custom or OpenSpec schema
- **THEN** this gate does not run

#### Scenario: Archive-ready reads the same set

- **WHEN** `cospec status` or `cospec list` reports a complete `feat` that
  declares `skip_specs: true`
- **THEN** `archiveReady` is true, and the text of `status` marks its specs
  skipped

## MODIFIED Requirements

### Requirement: --no-validate skips only revalidation

`cospec archive <change> --no-validate` SHALL skip only cospec's revalidation
(`validateChange`) and forward `--no-validate` to the wrapped `archive -y`.
Every other gate SHALL still run, preceded by a stderr banner, in text and
`--json` mode, saying revalidation was skipped and naming the gates that still
run. cospec SHALL NOT prompt, so the binary's `archive_confirmation_required`
refusal has no cospec counterpart.

#### Scenario: Both hard gates still refuse under --no-validate

- **WHEN** `cospec archive c1 --no-validate` runs on a change with a bare `[ ]`
  verification row, and again on a change whose MODIFIED block drops a living
  scenario
- **THEN** each is refused by its hard gate with exit 1, nothing is moved, and
  stderr carries the revalidation-skipped banner

#### Scenario: A change validation would refuse archives

- **WHEN** `cospec archive c1 --no-validate` runs on a change that only
  revalidation refuses (a delta the binary also archives under `--no-validate`)
- **THEN** the change archives with exit 0, the banner is on stderr, and the
  main specs equal what `openspec archive c1 -y --no-validate` writes on a copy

#### Scenario: The gates that still run are named

- **WHEN** `cospec archive c1 --no-validate` runs
- **THEN** the namespace-folder refusal, the required-artifacts gate, the tasks
  gate, `archive/verification-incomplete`, the archive-slot check,
  `archive/scenario-preservation`, the on-disk move verification and the
  post-merge spot-check all still run, and the banner names them

### Requirement: Archive names why no spec sync happened

When `cospec archive` passes `--skip-specs` to the wrapped archive, its `Specs:`
line SHALL name which reason applied: the user passed `--skip-specs`, the
change's schema is a cospec type with no specs artifact, or the change has no
delta spec files. Under `--json` the document SHALL carry `specsSkipReason` with
the value `flag`, `schema` or `no-deltas`, and the existing `specs: "skipped"`
value SHALL stay as it is.

#### Scenario: A specs-bearing change with no delta files says so

- **WHEN** `cospec archive c1` runs on a `feat` change with no files under
  `specs/` that declares `skip_specs: true`
- **THEN** the `Specs:` line says there were no delta specs and so no spec sync,
  and `--json` carries `specsSkipReason: "no-deltas"`

#### Scenario: An unresolved schema is not reported as one without specs

- **WHEN** `cospec archive c1 --no-validate` runs on a change with delta specs
  whose schema resolves nowhere
- **THEN** the main specs equal what `openspec archive c1 -y --no-validate`
  writes on a copy, and `--json` carries the applied counts in `specs` and no
  `specsSkipReason`
