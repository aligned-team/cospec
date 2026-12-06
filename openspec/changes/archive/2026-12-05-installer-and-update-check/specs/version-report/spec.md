# Spec Delta

## MODIFIED Requirements

### Requirement: Version check reports update availability

`cospec version --check` SHALL read the latest cospec release from the npm
registry through an injectable endpoint, report `update.status` and an upgrade
`command` spelled for the detected install type, and SHALL degrade to `offline`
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

- **WHEN** the resolved OpenSpec version falls outside `>=1.0.0 <2.0.0`
- **THEN** the report flags `openspec.inRange: false` and names the remedy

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
