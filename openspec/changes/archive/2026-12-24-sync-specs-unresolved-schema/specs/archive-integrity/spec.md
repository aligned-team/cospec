# Spec Delta

## MODIFIED Requirements

### Requirement: Archive names why no spec sync happened

When `cospec archive` passes `--skip-specs` to the wrapped archive, its `Specs:`
line SHALL name which reason applied: the user passed `--skip-specs`, the
change's schema is a cospec type with no specs artifact, or the change has no
delta spec files. Under `--json` the document SHALL carry `specsSkipReason` with
the value `flag`, `schema` or `no-deltas`, and the existing `specs: "skipped"`
value SHALL stay as it is.

#### Scenario: A specs-bearing change with no delta files says so

- **WHEN** `cospec archive c1` runs on a `feat` change with no files under
  `specs/`
- **THEN** the `Specs:` line says there were no delta specs and so no spec sync,
  and `--json` carries `specsSkipReason: "no-deltas"`

#### Scenario: An unresolved schema is not reported as one without specs

- **WHEN** `cospec archive c1 --no-validate` runs on a change with delta specs
  whose schema resolves nowhere
- **THEN** the main specs equal what `openspec archive c1 -y --no-validate`
  writes on a copy, and `--json` carries the applied counts in `specs` and no
  `specsSkipReason`
