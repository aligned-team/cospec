## MODIFIED Requirements

### Requirement: Interactive config subcommands hand over the terminal

`cospec config edit`, `config profile` with no preset, and `config reset --all`
without `-y`/`--yes` SHALL be terminal-handover execs: the embedded copy is
spawned with inherited stdio, `shell: false`, `OPENSPEC_TELEMETRY=0` and
`OPENSPEC_NO_COMPLETIONS=1`, and the child's exit code, including `130` for a
cancelled prompt, SHALL propagate unchanged. They SHALL declare no
`RunExpectation` (the handover exception). Each SHALL pre-validate before
handing over.

#### Scenario: Editing hands the terminal to the editor

- **WHEN** `cospec config edit` is invoked
- **THEN** cospec spawns the wrapped `openspec config edit` with inherited stdio
  and exits with exactly the child's exit code

#### Scenario: A cancelled prompt propagates 130

- **WHEN** `cospec config profile` is cancelled at its interactive menu and the
  wrapped process exits 130
- **THEN** `cospec config profile` exits 130 rather than normalising the code

#### Scenario: A piped answer reaches the reset confirm as it reaches the binary's

- **WHEN** `cospec config reset --all` runs with stdin a pipe
- **THEN** `</dev/null` cancels it with `Reset cancelled.` and exit `130`,
  resetting nothing, and `(sleep 3; echo y) |` resets the global config with
  exit `0`, as the binary answers each under Node with telemetry off

#### Scenario: An answer already waiting on the pipe is taken

- **WHEN** `cospec config reset --all` runs with `y` or `n` already waiting on
  its stdin pipe when the prompt is drawn
- **THEN** `echo y |` resets the global config and `echo n |` prints
  `Reset cancelled.`, resetting nothing, each with exit `0`

#### Scenario: A non-TTY caller gets upstream's own refusal

- **WHEN** `cospec config profile` runs with no preset and no TTY attached
- **THEN** upstream's own interactive-mode-required error is relayed, its
  `openspec config profile core` spelled `cospec config profile core`, and its
  exit code propagated, with no cospec-invented substitute

#### Scenario: A handover leaf's parse refusal is answered before the handover

- **WHEN** `cospec config edit --bogus`, `cospec config reset --all --bogus` or
  `cospec config profile --bogus` runs, with or without `--json`
- **THEN** stderr is the refusal the binary prints for the same argv, the exit
  code is 1, and no editor or prompt is started

#### Scenario: Pre-validation answers parse refusals on cospec's streams

- **WHEN** a handover subcommand's argv is parsed against the command table and
  commander would refuse it
- **THEN** cospec answers on its own streams exactly as the binary does, ahead
  of the `--json` envelope

#### Scenario: Profile without a TTY or with an unreadable config is piped

- **WHEN** `cospec config profile` runs with no preset
- **THEN** it first reads the global config with a read-only
  `config list --json`, relaying the binary's unreadable-config refusal
  respelled without handing over, and when cospec's stdout is not a TTY (the
  binary's own test) it runs as a piped call relayed through the allowlist

#### Scenario: Reset without a TTY forwards stdin to the confirm

- **WHEN** `cospec config reset --all` without `-y` runs with cospec's stdin not
  a TTY (the binary's own test, its confirm reading stdin)
- **THEN** it runs as a piped call forwarding stdin unmodified: input arriving
  after the prompt is drawn is taken, a closed input cancels with exit `130`,
  and input already waiting when it is drawn is taken, as the binary answers
  under Node with telemetry off

#### Scenario: The profile picker changes the global config only

- **WHEN** `cospec config profile` runs on a terminal in a project and the
  selection is changed or kept
- **THEN** the picker runs in an empty private temporary directory, so it asks
  no apply question, runs no `update` and prints no drift warning, the project
  is unchanged, and the global config holds the selection

#### Scenario: The picker's directory is removed however it ends

- **WHEN** the picker exits, is cancelled or fails, or cospec receives SIGINT,
  SIGQUIT, SIGTERM or SIGHUP while it runs
- **THEN** the temporary directory is removed and cospec exits with the child's
  exit code

#### Scenario: An unusable temp dir does not stop the picker

- **WHEN** `cospec config profile` runs on a terminal and the system temp dir is
  missing or cannot be written
- **THEN** the picker runs in an empty private directory in cospec's cache,
  which is removed afterwards

#### Scenario: A relative config home names the same file

- **WHEN** the picker runs with a relative `XDG_CONFIG_HOME`
- **THEN** the selection is written to the file that path names from the
  invocation directory

#### Scenario: A cospec started by the editor is a normal cospec

- **WHEN** the editor that `cospec config edit` starts runs `cospec version`
- **THEN** it prints cospec's version report
