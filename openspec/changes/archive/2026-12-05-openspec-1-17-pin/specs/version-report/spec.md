# Spec Delta

## MODIFIED Requirements

### Requirement: Version command reports both tools

`cospec version` SHALL print cospec's version, its install type (`npm-global`,
`npx`, `bunx`, `standalone`, `mise`, or `source`), and the wrapped OpenSpec
version with how it was resolved (`embedded` or `package`). It SHALL exit 0 and
SHALL make no network request without `--check`.

#### Scenario: Plain version report

- **WHEN** a user runs `cospec version` from the compiled standalone binary
- **THEN** it prints the cospec version, install type `standalone`, and the
  embedded OpenSpec version `1.17.0`, and exits 0

#### Scenario: Top-level --version is unchanged

- **WHEN** a user runs `cospec --version`
- **THEN** it still prints only cospec's bare version string
