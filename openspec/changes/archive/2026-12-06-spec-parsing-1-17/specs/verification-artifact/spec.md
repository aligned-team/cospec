# Spec Delta

## MODIFIED Requirements

### Requirement: Project-declared layers are read from the config and checked by doctor

The row-validating gates (`validate`, `apply`, `archive`, `sync-specs`) and the
`status`/`list` readiness verdict SHALL read `verification.layers` from
`openspec/config.yaml` (else `config.yml`) and accept a row on one of those
layers, each spelled with or without `@`. A missing config SHALL add none; an
unreadable or unparseable one SHALL fail loud; a malformed `verification`,
`layers`, or entry SHALL add none and not fail. The `verification/layer-unknown`
hint SHALL name any declared layers.

#### Scenario: A declared layer passes every gate, an undeclared one still fails

- **WHEN** `openspec/config.yaml` declares `verification.layers: [uat]` and one
  row names `@uat` and another `@staging`
- **THEN** `cospec validate --strict` emits no `verification/layer-unknown` for
  the `@uat` row and emits it for the `@staging` row, and `cospec apply` and
  `cospec archive` clear their validation gate for a change whose rows name only
  `@uat`

#### Scenario: Every YAML spelling of a declared layer is accepted

- **WHEN** the config declares `uat` as a block list, a flow list, or with a
  leading `@` (`"@uat"`)
- **THEN** a row naming `@uat` is accepted in each case

#### Scenario: A malformed declaration is ignored by gates and warned by doctor

- **WHEN** the config's `verification:` is a scalar, or `layers:` is a mapping
  or scalar, or an entry is a number or contains whitespace
- **THEN** gates add no layer for it and do not crash, and `cospec doctor`
  reports a `config` WARNING naming the malformed key

#### Scenario: status and list agree with validate and archive on a declared layer

- **WHEN** the config declares `verification.layers: [uat]` and a `fix` change
  whose tasks are done and whose gate is clear has resolved rows only, one of
  them a `[x]` or `[~] ... -> defer: <reason>` row naming `@uat`
- **THEN** `cospec status <slug> --json` reports `archiveReady: true` with an
  empty `verification.blockedReasons`, `cospec list --json` reports
  `archiveReady: true` for the change, `cospec validate <slug> --strict` passes,
  and `cospec archive <slug>` moves the change; without the declaration,
  `status` and `list` report `archiveReady: false` and `status` names
  `verification/layer-unknown` in `verification.blockedReasons`

#### Scenario: A config that cannot be read or parsed fails loud

- **WHEN** `openspec/config.yaml` declares `verification.layers: [uat]` but does
  not parse as YAML, or `openspec/config.yaml` is a directory, and a `fix`
  change whose tasks are done and whose gate is clear has a resolved row naming
  `@uat`
- **THEN** `cospec validate <slug> --strict` exits 1 with the binary's
  `unparseable_config` or `unreadable_config` refusal naming the file and no
  item report, `cospec archive <slug>` warns with
  `Warning: could not parse <path> (<detail>); ignoring it.`, refuses on
  `verification/config-unreadable` with no `verification/layer-unknown`, and
  leaves the change in place, `cospec status <slug> --json` reports
  `archiveReady: false` with the `verification/config-unreadable` reason in
  `verification.blockedReasons`, `cospec list --json` reports
  `archiveReady: false`, and `cospec doctor` reports the directory as a config
  it could not read (`EISDIR`)

#### Scenario: An unreadable config fails every ledger it governs

- **WHEN** `openspec/config.yaml` exists but cannot be read or is not YAML
- **THEN** `cospec validate` refuses the whole run with the binary's config
  failure before any ledger is read, while `apply`, `archive`, `sync-specs`,
  `status` and `list` print the binary's
  `Warning: could not parse <path> (<detail>); ignoring it.` on stderr once per
  invocation and fail every ledger with a row outside the core layers (the rows
  the config governs) with a `verification/config-unreadable` ERROR naming the
  file and cause, in place of any `verification/layer-unknown`; a ledger of
  core-layer rows needs no config and is judged as with none, so a change the
  binary's archive accepts is not refused for it

#### Scenario: What counts as a malformed declaration

- **WHEN** `verification` is not a mapping, `layers` is not a list, or an entry
  is not a non-empty string without whitespace
- **THEN** that entry adds no layer and no gate fails because of it

#### Scenario: Doctor warns on a malformed or unreadable config

- **WHEN** `cospec doctor` runs with a malformed `verification.layers`, or a
  config it cannot read
- **THEN** it emits a `config` WARNING for the malformed declaration, and
  reports the unreadable config as unreadable, naming the error code, rather
  than as one that does not parse
