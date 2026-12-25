## MODIFIED Requirements

### Requirement: Validate --archived delegates archived-change validation

`cospec validate --archived` SHALL validate archived changes by pure delegation
to `openspec validate --archived`, threading the root's store arguments and the
non-interactive/JSON flags the other delegated modes use, and running none of
cospec's change-centric rules. The delegated envelope SHALL render through
cospec's issue shape, exiting 1 when any item fails. Validation without
`--archived` SHALL be unchanged.

#### Scenario: An invalid archived change is surfaced

- **WHEN** `cospec validate --archived --json` runs in a repo whose archive
  contains a change with an incomplete task list
- **THEN** the delegated ERROR is surfaced in cospec's issue-reporting shape and
  the command exits 1

#### Scenario: A clean archive passes

- **WHEN** `cospec validate --archived` runs against an archive with no issues
- **THEN** the command reports no issues and exits 0

#### Scenario: Other validate modes are unchanged

- **WHEN** `cospec validate <slug>`, `cospec validate --specs`, and
  `cospec validate --all` run
- **THEN** their behavior and exit codes are unchanged from before this change

#### Scenario: An older runtime relays a clean error

- **WHEN** the wrapped binary answers `validate --archived` with a plain error
- **THEN** cospec relays that error and exits non-zero rather than reporting a
  clean archive

### Requirement: Validate relays are spelled through cospec

Every issue message `cospec validate` relays from the binary, and each message
and fix of the failure document the binary answers `--archived` with, SHALL
spell each allowlisted upstream remedy through cospec, every other byte
unchanged. That failure document SHALL be the answer: one document with the
binary's exit code under `--json`, else `cospec: <message>` on stderr.

#### Scenario: An unreadable archive's --archived failure is the binary's

- **WHEN** `cospec validate --archived --json` runs with
  `openspec/changes/archive/` at mode 000
- **THEN** it prints the binary's one `validate_error` document and exits 1, as
  the binary does, and the text form prints `cospec: <message>` alone

#### Scenario: The no-deltas tip names cospec

- **WHEN** a delegated issue carries the binary's
  `Tip: run "openspec change show <change-id> --json --deltas-only"` sentence
- **THEN** cospec's report carries that sentence in its cospec spelling and no
  bare `openspec` command
