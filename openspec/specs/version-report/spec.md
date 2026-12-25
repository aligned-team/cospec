# version-report Specification

## Purpose

Defines `cospec version`: how cospec reports its own version and install type,
the version of the OpenSpec it ships, and whether a newer cospec release is
available, in a JSON document that keeps upstream's shape.

## Requirements

### Requirement: Version command reports both tools

`cospec version` SHALL print cospec's version, its install type (`npm-global`,
`npx`, `bunx`, `standalone`, `mise`, `nix`, or `source`), and the version of the
OpenSpec it embeds. It SHALL exit 0 and SHALL make no network request without
`--check`.

#### Scenario: Plain version report

- **WHEN** a user runs `cospec version` from the compiled standalone binary
- **THEN** it prints the cospec version, install type `standalone`, and the
  embedded OpenSpec version `1.17.0`, and exits 0

#### Scenario: Top-level --version is unchanged

- **WHEN** a user runs `cospec --version`
- **THEN** it still prints only cospec's bare version string

#### Scenario: A Nix store binary is reported as nix

- **WHEN** a user runs `cospec version` from a compiled binary whose real path
  is under `/nix/store/`, directly or through a symlink
- **THEN** the install type is `nix`, and a path that only contains `nix/store`
  further down is not

### Requirement: Version JSON keeps upstream's document shape

`cospec version --json` SHALL emit one document with upstream's `schemaVersion`,
`version`, and `install` keys, and with `--check` also its `update` object
(`status` of `available|current|disabled|offline`, `latest`, `command`,
`canSelfUpgrade`), describing cospec. `update` MAY also carry `advice`, words
for an install that has no command. cospec-only facts SHALL sit under a
non-colliding `openspec` key: `version`, `source` (`embedded`), `inRange`
(`true`) and `range` (the pin).

#### Scenario: Key oracle without check

- **WHEN** the key oracle compares `cospec version --json` with the pinned
  `openspec version --json`
- **THEN** no upstream key is missing and `openspec` carries the wrapped facts

#### Scenario: Key oracle with check

- **WHEN** the key oracle compares `cospec version --check --json` with
  `openspec version --check --json`
- **THEN** `update` carries every upstream key with upstream's status vocabulary

### Requirement: Version check reports update availability

`cospec version --check` SHALL read the latest cospec release from the npm
registry through an injectable endpoint, report `update.status` and the install
type's upgrade `command` or `advice`, and SHALL degrade to `offline`
(unreachable, timeout, malformed answer) or `disabled` (`COSPEC_NO_UPDATE_CHECK`
set to a non-empty value other than `0`, or `OPENSPEC_NO_UPDATE_CHECK` set to
any value, as OpenSpec reads it) with exit 0.

#### Scenario: Update available

- **WHEN** the registry fixture answers with a newer version
- **THEN** `update.status` is `available` and `command` matches the install type

#### Scenario: Offline

- **WHEN** the registry fixture times out or answers malformed JSON
- **THEN** the local report still prints, `update.status` is `offline`, and the
  exit code is 0

#### Scenario: Wrapped binary out of range

- **WHEN** the project holds an OpenSpec of another version, such as 2.0.0
- **THEN** the report still names the embedded version, with
  `openspec.source: "embedded"` and `openspec.inRange: true`, and no remedy

#### Scenario: Either prefix disables the check

- **WHEN** `cospec version --check` runs with `COSPEC_NO_UPDATE_CHECK=1`, or
  with `OPENSPEC_NO_UPDATE_CHECK=1`, and no registry request is possible
- **THEN** `update.status` is `disabled`, no request is made, and the exit code
  is 0

#### Scenario: Empty and zero leave the check on

- **WHEN** `cospec version --check` runs with `COSPEC_NO_UPDATE_CHECK` empty or
  `0` and `OPENSPEC_NO_UPDATE_CHECK` unset
- **THEN** the registry is asked and `update.status` is not `disabled`

#### Scenario: OpenSpec's spelling disables the check for any value

- **WHEN** `cospec version --check` runs with `OPENSPEC_NO_UPDATE_CHECK` set to
  `0`, to the empty string, or to `true`, and `COSPEC_NO_UPDATE_CHECK` unset
- **THEN** `update.status` is `disabled`, no request is made, and
  `update.status` equals what `openspec version --check` reports for the same
  value

#### Scenario: Nix install gets words, not a command

- **WHEN** the registry fixture answers with a newer version and the install
  type is `nix`
- **THEN** `update.command` is `null`, `update.advice` says to update the flake
  input or the package, the text report prints that sentence and no command, and
  the exit code is 0
