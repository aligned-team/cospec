# Spec Delta

## ADDED Requirements

### Requirement: Validate refuses a project config it cannot read or parse

Right after the root is resolved, before `--archived`, item resolution or any
scope, `cospec validate` SHALL check the root's `openspec/config.yaml` (else
`config.yml`), the store's own under `--store` or a `store:` pointer. When the
file cannot be read or does not parse as YAML, it SHALL print the pinned
binary's error and fix, or under `--json` its one `status` document with code
`unreadable_config` or `unparseable_config`, and exit 1, exactly as the binary
does.

#### Scenario: An unparseable config refuses every scope

- **WHEN** `openspec/config.yaml` is not valid YAML and `cospec validate --all`,
  `cospec validate <spec>`, `cospec validate --archived` and
  `cospec validate nope` each run
- **THEN** each prints `Error: Could not parse <file> (<first line>).` and
  `Fix: Fix the YAML syntax in <file>.` on stderr, nothing on stdout, and exits
  1, as the pinned `openspec validate` does for the same arguments

#### Scenario: The JSON form is the binary's failure document

- **WHEN** `cospec validate --all --json` runs under the same config
- **THEN** stdout is exactly the binary's
  `{status: [{severity: "error", code: "unparseable_config", message, fix}]}`
  document, with no `items`, stderr carries no `could not parse … ignoring it`
  warning, and the exit code is 1

#### Scenario: An unreadable config is unreadable_config

- **WHEN** `openspec/config.yaml` is a directory and `cospec validate --all`
  runs, in text and with `--json`
- **THEN** cospec prints `Error: Could not read <file> (<cause>).` and
  `Fix: Make <file> a readable file, or remove it.`, or the one document with
  code `unreadable_config`, and exits 1, as the binary does

#### Scenario: config.yml is read when config.yaml is absent

- **WHEN** the root has no `openspec/config.yaml` and its `openspec/config.yml`
  does not parse
- **THEN** `cospec validate --all` refuses naming `config.yml`, as the binary
  does

#### Scenario: A store's broken config refuses under --store

- **WHEN** `cospec validate --all --store s1 --json` runs and the store's own
  `openspec/config.yaml` does not parse
- **THEN** stdout equals the document the pinned binary prints for the same
  call, naming the store's config file, and the exit code is 1

#### Scenario: A missing config is no refusal

- **WHEN** the root has neither `openspec/config.yaml` nor `config.yml`
- **THEN** `cospec validate --all` validates as before

### Requirement: Gates other than validate carry on past a broken project config

`cospec apply`, `sync-specs` and `archive` SHALL NOT refuse because the project
config cannot be read or parsed. Each SHALL warn with the binary's
`Warning: could not parse <path> (<detail>); ignoring it.`, judge the change by
its own rules, and not report the binary's config failure as a finding.
`verification/config-unreadable` SHALL fail only a ledger with a row outside the
core layers.

#### Scenario: Archive accepts what the binary's archive accepts

- **WHEN** a delegated `spec-driven` change with a valid delta is archived with
  `cospec archive` while `openspec/config.yaml` does not parse
- **THEN** the change archives with exit 0, the main specs equal what
  `openspec archive <slug> -y` writes on a copy, stderr carries the warning, and
  no `openspec/validate` finding is reported

#### Scenario: Apply and sync-specs report no relayed config finding

- **WHEN** `cospec apply <slug>` and `cospec sync-specs <slug>` run under the
  same config on a change whose delegated validate the binary refuses only for
  the config
- **THEN** neither reports an `openspec/validate` finding for it, and each
  decides on its own checks

#### Scenario: A verification ledger still fails loud

- **WHEN** a `fix` change whose `verification.md` has a row on a layer outside
  the core set is archived under the same config
- **THEN** `cospec archive` refuses on `verification/config-unreadable` alone,
  with no `openspec/validate` finding beside it, while the same change with only
  core-layer rows archives, as the pinned `openspec archive -y` archives it
