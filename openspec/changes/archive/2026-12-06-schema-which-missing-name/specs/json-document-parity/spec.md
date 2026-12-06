# Spec Delta

## MODIFIED Requirements

### Requirement: Every --json failure is one document

Under `--json` a command SHALL answer every failure with exactly one JSON
document on stdout, unless the binary answers in text (relayed). A
root-selection failure SHALL carry the binary's per-command payload
(`{changes: [], root: null}` for `list` and `status --all`,
`{specs: [], root: null}` for `list --specs`), a selection diagnostic such as an
unknown store keeping its own code. A list-time read failure SHALL be the
binary's own answer when it reads that path, else a per-row `error`.

#### Scenario: Apply names an unknown change in one document

- **WHEN** `cospec apply nope --json` runs
- **THEN** stdout is one
  `{status: [{severity: "error", code: "change_error", message}]}` document
  naming `nope`, stderr carries nothing, and the exit code is 1

#### Scenario: A raw registry failure carries the command's code

- **WHEN** `cospec list --json --store s1` runs with an unreadable store
  registry
- **THEN** stdout is
  `{changes: [], root: null, status: [{…, code: "list_error", message}]}` and
  the exit code is 1, as the binary answers

#### Scenario: An unknown store carries the command's payload

- **WHEN** `cospec list --json --store nope` runs with stores registered
- **THEN** stdout is
  `{changes: [], root: null, status: [{…, code: "unknown_store", message, target, fix}]}`
  and the exit code is 1, as the binary answers

#### Scenario: A raw resolver failure carries the binary's per-command code

- **WHEN** the resolver fails in a way the binary rethrows rather than turning
  into a selection diagnostic, such as an unreadable store registry
- **THEN** the document's code is `list_error` for `list`, `change_error` for
  `status` and `apply`, and `validate_error` for `validate`

#### Scenario: Every early apply exit is a status document

- **WHEN** `cospec apply --json` exits early on no `openspec/` root, an unknown
  change, or a failed wrapped call that the binary did not answer in text
- **THEN** stdout is `{status: [{severity: "error", code, message, fix?}]}` and
  the exit code is 1

#### Scenario: A text-answered failure is relayed, not wrapped

- **WHEN** a command runs with `--json` and the wrapped call it makes answers a
  failure with a non-zero exit, nothing on stdout and its diagnostic on stderr,
  whether that command is a disciplined passthrough or `list`, `status`, `view`,
  `validate`, `archive`, `sync-specs`, `apply`, `instructions`, `new` or `store`
- **THEN** cospec exits 1 and prints that stderr as the binary did, remedies
  spelled `cospec`, with nothing on stdout and no wrapped-call violation
  message; `doctor` reports the same reason as a finding inside its own report
  and the hidden `__complete` stays silent

#### Scenario: A crash is relayed as the binary printed it

- **WHEN** the wrapped binary crashes with an uncaught exception, exit 1, its
  stack trace on stderr and nothing on stdout
- **THEN** it is relayed like any text-answered failure; an exit-0 answer
  without its document, and a failure with nothing on either stream, are still
  wrapped-call violations

#### Scenario: Status refuses --all with --change in the binary's document

- **WHEN** `cospec status --json --change <slug> --all` runs
- **THEN** stdout is one document carrying `changes: []`, `root: null` and the
  binary's `status` diagnostic (code `change_error`), beside cospec's own
  `error` key, and the exit code is 1
