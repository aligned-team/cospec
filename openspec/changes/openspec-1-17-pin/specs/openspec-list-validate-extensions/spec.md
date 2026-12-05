# Spec Delta

## ADDED Requirements

### Requirement: Scenarios without a trigger or outcome warn

`cospec validate` SHALL relay the pinned binary's WARNING for a `#### Scenario:`
block, in a change's ADDED or MODIFIED requirement or in a living spec, that has
no WHEN/GIVEN step or no THEN step. `--strict` SHALL fail on it, while plain
validate and `cospec archive` SHALL NOT. No native rule ID SHALL be added for
it. The specs artifact instruction SHALL state the rule with cospec's spelling.

#### Scenario: A step-less ADDED scenario fails strict only

- **WHEN** a change ADDs a requirement whose only scenario is plain prose and
  `cospec validate <slug>` runs with and without `--strict`
- **THEN** both runs relay the binary's
  `scenario "<name>" is missing a WHEN/GIVEN step and a THEN step` WARNING, the
  strict run exits nonzero, the plain run exits 0, and the pinned
  `openspec validate` reaches the same verdicts

#### Scenario: A living scenario with no outcome fails strict

- **WHEN** a living spec's scenario has a WHEN step and no THEN step and
  `cospec validate --specs --strict` runs
- **THEN** it relays the binary's `is missing a THEN step` WARNING for that
  requirement and exits nonzero, as the pinned binary does

#### Scenario: Archive is not blocked by the warning

- **WHEN** a change whose only finding is the scenario-step WARNING is archived
  with `cospec archive`
- **THEN** the archive succeeds and the move is verified on disk, as the pinned
  binary's archive succeeds

#### Scenario: The specs instruction names cospec

- **WHEN** `cospec instructions specs --change <id>` runs for a typed change,
  and for a change on the built-in `spec-driven` schema
- **THEN** each instruction says every scenario must have a WHEN/GIVEN step and
  a THEN step, spelled `cospec validate` and `cospec validate --strict`, and
  names no bare `openspec` command
