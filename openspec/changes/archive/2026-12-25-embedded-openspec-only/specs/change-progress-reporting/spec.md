## MODIFIED Requirements

### Requirement: Wrapped apply advisories are declared and relayed

`cospec apply` SHALL declare, not pass through untyped, the wrapped
`instructions apply --json` fields `warnings` (non-blocking observations) and
`missingPrerequisites` (the binary's view of what the change still needs), both
optional. Both SHALL be advisory only: neither SHALL move the exit code or add a
block, since cospec's gate decides first, nor override a `skip_specs` decision
cospec's precedence already made. `warnings` SHALL reach the human transcript as
well as `--json`.

#### Scenario: Warnings are declared and relayed on both surfaces

- **WHEN** `cospec apply --json` runs on a change the wrapped binary warns about
- **THEN** the document carries a typed `warnings` array, the same warnings
  appear in the human transcript, and the exit code is `0`

#### Scenario: Missing prerequisites never add a block

- **WHEN** `cospec apply --json` runs on a change missing several artifacts
- **THEN** the wrapped `missingPrerequisites` is a superset of cospec's own
  `missingArtifacts`, and the exit code is the one cospec's own gate decided

#### Scenario: cospec's skip_specs precedence still wins

- **WHEN** a change cospec considers correctly specs-skipping is applied, and
  the wrapped payload warns about the same marker
- **THEN** the warning is relayed as an advisory and cospec's precedence
  decision is unchanged

#### Scenario: A wrapped binary that emits neither field is tolerated

- **WHEN** the wrapped payload carries neither field
- **THEN** `cospec apply --json` omits them rather than emitting empty arrays or
  failing to parse the payload

#### Scenario: Advisory fields never compete with the gate

- **WHEN** the wrapped payload carries `missingPrerequisites`
- **THEN** it is treated as a superset of cospec's `missingArtifacts`, not a
  competing verdict, and a payload that carries neither field is accepted
