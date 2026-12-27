# Spec Delta

## ADDED Requirements

### Requirement: A workset open with no terminal ends as its tool ends

With no TTY on stdin, `cospec workset open` SHALL give the tool cospec's own
stdin, stdout and stderr, SHALL NOT read or rewrite what the tool prints, and
SHALL exit with the code the binary gives.

#### Scenario: The tool's exit code and signals are kept

- **WHEN** the launched tool exits with any code, or is killed by a signal
- **THEN** cospec exits with that code, or 128 plus the signal number

#### Scenario: The tool's bytes and input are its own

- **WHEN** the tool reads stdin, prints bytes that are not UTF-8 or a sentence
  that matches a remedy, or leaves a background child holding the streams
- **THEN** it reads cospec's stdin, its bytes reach the same streams unchanged,
  and cospec exits when the binary does, without waiting for that child

#### Scenario: The binary's own refusal is spelled through cospec

- **WHEN** the binary refuses the open or fails to launch the tool
- **THEN** its own lines name `cospec` in their remedies and cospec exits 1

#### Scenario: A run that says nothing is not a success

- **WHEN** the OpenSpec run ends having printed nothing of its own
- **THEN** stderr says so in one line, and an exit of 0 becomes 1

### Requirement: A signal during a workset open waits for the tool

While a handed-over `workset open` runs, the cospec binary SHALL meet SIGINT or
SIGTERM by waiting for the run, SHALL forward SIGTERM to it except on Windows,
SHALL NOT forward SIGINT, and SHALL end as the run ends: with its exit code, or,
except on Windows, by the signal that ended it.

#### Scenario: A tool that handles the signal keeps its exit code

- **WHEN** SIGINT reaches the process group, or SIGTERM reaches the cospec
  binary, while a tool that handles it runs
- **THEN** the binary ends after the tool, with the tool's exit code
- **AND** the run gets no second SIGINT from cospec

#### Scenario: A signal before any tool ends the run

- **WHEN** SIGINT reaches the process group, or SIGTERM reaches the cospec
  binary, while the run has not started a tool, at the tool picker included
- **THEN** the run dies of it and, except on Windows, cospec ends by the same
  signal, so a shell sees 128 plus its number and stops its script

#### Scenario: A SIGINT to cospec alone is not passed on

- **WHEN** SIGINT reaches the cospec binary alone while a handed-over run is
  alive
- **THEN** cospec sends the run no signal and goes on waiting for it

## MODIFIED Requirements

### Requirement: Workset group passthrough with a terminal-handover exec

`cospec workset create|list|remove` SHALL wrap `openspec workset`, keeping
`--member`/`--tool`/`--yes`/`--json` and the one-document failure mirror.
`cospec workset open` SHALL found the **terminal-handover class**: wrapped calls
whose child owns the terminal for an editor or prompt. Each member SHALL spawn
the embedded copy with inherited stdio and `shell: false`, propagate the child's
exit code unchanged (`130` included), emit no JSON, and declare no
`RunExpectation`.

#### Scenario: Create then list shows the workset

- **WHEN** `cospec workset create <name>` succeeds and is followed by
  `cospec workset list --json`
- **THEN** the JSON list includes an entry for `<name>`

#### Scenario: Remove without confirmation is refused

- **WHEN** `cospec workset remove <name>` runs non-interactively without `--yes`
- **THEN** the command refuses and exits non-zero without deleting the workset

#### Scenario: Open propagates the child's exit code

- **WHEN** `cospec workset open <name>` is invoked on an interactive terminal
  for a saved workset
- **THEN** the command spawns `openspec workset open <name>` with inherited
  stdio and exits with exactly the child process's exit code

#### Scenario: A handover call declares no run expectation

- **WHEN** any terminal-handover member hands the terminal over
- **THEN** it spawns the embedded copy with inherited stdio and `shell: false`,
  declares no `RunExpectation`, and emits no JSON document of its own

#### Scenario: A missing or unknown workset subcommand is one document

- **WHEN** `cospec workset --json`, `cospec workset bogus --json` or
  `cospec workset -- --bogus --json` runs
- **THEN** stdout is exactly one JSON document whose `status[0].code` is
  `unknown_workset_subcommand` and whose message names `cospec workset`, exit 1,
  as the binary answers the same argv
- **AND WHEN** the same argv runs without `--json`
- **THEN** stderr is the binary's `Error: …` line with `cospec workset` in place
  of `openspec workset`, exit 1

#### Scenario: Open refuses JSON without opening anything

- **WHEN** `cospec workset open <name> --json` runs
- **THEN** stdout is exactly one document whose `status[0].code` is
  `workset_open_json_unsupported` and whose fix reads
  `Inspect worksets with: cospec workset list --json`, exit 1, and no tool is
  launched

#### Scenario: A non-interactive or unsaved open is answered piped

- **WHEN** `cospec workset open <name>` runs with no TTY on stdin
- **THEN** the run is handed over on cospec's own stdio, OpenSpec's own lines
  are spelled through cospec, so a refusal's remedy reads `cospec workset …`,
  cospec exits with the run's code, and no
  `Tip: Run 'openspec completion install'` line is printed
- **AND WHEN** it names, on a terminal, a workset that is not saved
- **THEN** the call runs piped and the binary's refusal is printed with its
  remedy spelled `cospec workset …`, its exit code propagated
- **AND WHEN** the saved workset names an installed workspace-file tool and
  stdin has no TTY
- **THEN** the binary opens it and cospec exits 0

#### Scenario: A next-step line names cospec

- **WHEN** `cospec workset create <name> --member <path>` succeeds, and
  `cospec workset list` runs with no workset saved
- **THEN** the lines read `Open it any time with: cospec workset open <name>`
  and `No worksets saved. Create one with: cospec workset create`, and every
  other line is the binary's

#### Scenario: Bad subcommands and failures are the binary's

- **WHEN** the workset subcommand is missing, unknown, option-shaped or after a
  `--`, or any workset call fails
- **THEN** the answer is the binary's own, delegated with the user's argv (the
  `--` kept) and `--json` threaded when asked, relayed with its sentences
  spelled through cospec, as one `unknown_workset_subcommand` document under
  `--json` for a bad subcommand

#### Scenario: Successful create and list are relayed verbatim

- **WHEN** `workset create` or `workset list` succeeds
- **THEN** the output is relayed as the binary wrote it, except whole next-step
  lines (`Open it any time with: …`, `No worksets saved. Create one with: …`),
  each spelled through cospec

#### Scenario: Why a handover declares no run expectation

- **WHEN** a terminal-handover call is reviewed against wrapped-call discipline
- **THEN** its missing `RunExpectation` is the documented exception, because
  inherited stdio leaves no captured stdout for a deny-list to inspect; `130` is
  the code the binary sets when a prompt is cancelled

#### Scenario: Open's spawn environment

- **WHEN** `cospec workset open` hands over the terminal
- **THEN** it threads neither `--json` nor `--no-color` and spawns with
  `OPENSPEC_TELEMETRY=0` and `OPENSPEC_NO_COMPLETIONS=1`; the class's other
  members are the interactive `cospec config` subcommands, specified by the
  config passthrough capability

#### Scenario: Every handover pre-validates

- **WHEN** a terminal-handover member is invoked
- **THEN** its argv is parsed against the command table and a refusal commander
  would raise is answered on cospec's streams exactly as the binary answers it;
  under `--json` the call is never handed over (`workset open` relays the
  binary's `workset_open_json_unsupported` document from a piped call); and a
  `--cwd` that is not a directory gets the resolver's `directory not found`
  refusal before anything spawns

#### Scenario: A child that cannot be interactive runs piped

- **WHEN** the child could not be interactive by the binary's own test (for
  `workset open`: no TTY on stdin, `CI` set, or `OPEN_SPEC_INTERACTIVE=0`)
- **THEN** a `config` leaf runs piped and its answer is relayed through the
  allowlist, and `workset open` is handed over with OpenSpec's own lines spelled
  through cospec

#### Scenario: Open checks the saved worksets first

- **WHEN** `cospec workset open` on a terminal names an unsaved workset, or one
  none of whose member folders exists, per a read-only `workset list --json`
- **THEN** it answers through the piped call, which the binary refuses before
  launching anything

### Requirement: A workset tool picker never reads an unreadable stdin

As the exception to the handover class's inherited stdin, on macOS and Linux an
interactive `workset open` with no `--tool` and no saved tool SHALL NOT hand
over a stdin that cannot be read, as its tool picker would wait on it: the call
SHALL run piped, with no stdin. With a tool given or saved the binary asks
nothing, and the call SHALL be handed over. With no terminal on stdin there is
no picker, and the call SHALL be handed over, readable or not.

#### Scenario: A tool picker is not started on an unreadable stdin

- **WHEN** `cospec workset open <name>` runs on macOS or Linux with no `--tool`,
  no saved tool and stdin a terminal that cannot be read, one opened for writing
  only
- **THEN** it ends without input, running piped with no stdin, and the refusal
  names `--tool`
- **AND WHEN** stdin is not a terminal and cannot be read
- **THEN** the run is handed over, asks nothing, and its refusal names `--tool`

#### Scenario: A given or saved tool opens on an unreadable terminal

- **WHEN** `cospec workset open <name>` runs on macOS or Linux with `--tool` or
  a saved tool, and stdin a terminal opened for writing only
- **THEN** the terminal is handed over, the tool's output reaches it and cospec
  exits with the tool's exit code
