# Spec Delta

## ADDED Requirements

### Requirement: update and doctor name their settings source

`cospec update` and `cospec doctor` SHALL print a `Settings:` line naming where
the installed-workflow and delivery settings come from, and SHALL carry it in
`installation.settings` in `--json`. The source SHALL be `global` only when the
machine-global config sets `profile` or `delivery`, and `project` otherwise.

#### Scenario: Global delivery is set

- **WHEN** the machine-global config sets `delivery: skills` and
  `cospec update --check` runs
- **THEN** stdout contains
  `Settings: machine-global config <path> (delivery skills)` and the JSON
  `installation.settings.source` is `global`

#### Scenario: Nothing is set

- **WHEN** the machine-global config sets neither `profile` nor `delivery`
- **THEN** the `Settings:` line reads `project defaults` and the source is
  `project`

#### Scenario: A workflows key alone is not a choice

- **WHEN** the machine-global config sets only `workflows`
- **THEN** the settings source is `project`
