# Spec Delta

## MODIFIED Requirements

### Requirement: Recognized change metadata keys

`.openspec.yaml`'s `skip_specs` and `retire_capabilities` keys SHALL be
recognized booleans in the loaded change metadata; a non-boolean value for
either SHALL be an ERROR naming the key. A key of lowercase `x-` plus at least
one character SHALL be extension metadata, never reported. `schemaVersion` and
every key the pinned binary's metadata schema recognizes SHALL count as
recognized. Any other key SHALL load but be named as a WARNING by `status`,
`validate`, `archive` and `instructions`.

#### Scenario: Keys load as booleans

- **WHEN** a change's `.openspec.yaml` declares `skip_specs: true` and
  `retire_capabilities: true`
- **THEN** the loaded change exposes both as booleans and `cospec validate`
  reports no unknown-key issue for them

#### Scenario: Non-boolean value is rejected

- **WHEN** `.openspec.yaml` declares `skip_specs: "yes"`
- **THEN** `cospec validate` emits an ERROR naming `skip_specs`

#### Scenario: Extension keys pass strict validation

- **WHEN** `.openspec.yaml` carries `x-goal: G-12` and `x-jiraKey: ABC-1`
- **THEN** `cospec validate --strict` reports no issue for either key

#### Scenario: cospec's schemaVersion stamp is not unknown

- **WHEN** a stamped change's `.openspec.yaml` carries `schemaVersion: 2`
- **THEN** `cospec validate --strict` and `cospec archive` report no unknown-key
  issue for it

#### Scenario: Other unknown keys still tolerated

- **WHEN** `.openspec.yaml` carries `skip_design: true`, `X-Tracker: 1`, or a
  bare `x-` key
- **THEN** the change still loads, `status`, `validate`, and `archive` name each
  key as ignored, and `cospec validate --strict` exits nonzero

#### Scenario: A delegated schemaVersion warning turns nothing red

- **WHEN** the delegated binary warns about a change's `schemaVersion` key
- **THEN** neither the cospec verdict nor a delegated archive fails because of
  that warning

#### Scenario: cospec's schemaVersion stamp is not unknown to instructions

- **WHEN** `cospec instructions <artifact>` runs on a change whose
  `.openspec.yaml` adds only `schemaVersion: 2`
- **THEN** its text and `--json` answers equal the answers without that key
- **AND WHEN** the file also carries `tracker: ABC`
- **THEN** both forms hold exactly one warning, which names `tracker` and not
  `schemaVersion`

#### Scenario: A listed key stays on one line

- **WHEN** `.openspec.yaml` carries an unknown key holding a line separator or a
  bidirectional control
- **THEN** cospec's warning lists the key as the pinned binary lists it, and
  marks the list as untrusted data
