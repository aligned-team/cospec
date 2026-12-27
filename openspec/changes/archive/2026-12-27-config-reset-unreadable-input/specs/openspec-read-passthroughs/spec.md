# Spec Delta

## ADDED Requirements

### Requirement: A workset tool picker never reads an unreadable stdin

As the exception to the handover class's inherited stdin, on macOS and Linux a
`workset open` with no `--tool` and no saved tool SHALL NOT hand over a stdin
that cannot be read, as its tool picker would wait on it: the call SHALL run
piped, as with no terminal on stdin. With a tool given or saved the binary asks
nothing, and the call SHALL be handed over.

#### Scenario: A tool picker is not started on an unreadable stdin

- **WHEN** `cospec workset open <name>` runs on macOS or Linux with no `--tool`,
  no saved tool and a stdin that cannot be read, a terminal opened for writing
  only included
- **THEN** it ends without input, running piped as with no terminal on stdin,
  and the refusal names `--tool`

#### Scenario: A given or saved tool opens on an unreadable terminal

- **WHEN** `cospec workset open <name>` runs on macOS or Linux with `--tool` or
  a saved tool, and stdin a terminal opened for writing only
- **THEN** the terminal is handed over, the tool's output reaches it and cospec
  exits with the tool's exit code
