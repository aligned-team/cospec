# Spec Delta

## ADDED Requirements

### Requirement: The npm launcher ends as its binary ends

The npm launcher SHALL wait for the platform binary and end as it ends: with its
exit code, or, except on Windows, by the signal that ended it when the runtime
names that signal. Where it cannot end by that signal it SHALL exit 1 without
waiting. While the binary runs it SHALL NOT end on SIGINT, nor, except on
Windows, on SIGQUIT, SIGHUP or SIGTERM. It SHALL pass SIGTERM and SIGHUP on to
the binary, except on Windows, and no other signal.

#### Scenario: A signal the binary handles

- **WHEN** SIGINT, SIGQUIT, SIGHUP or SIGTERM reaches the process group, on
  macOS or Linux, and the binary handles it and exits with a code
- **THEN** the launcher ends after the binary, with that code

#### Scenario: A binary that dies of a signal

- **WHEN** the binary is ended by a signal it does not handle and the runtime
  names, on macOS or Linux
- **THEN** the launcher ends by the same signal, or with exit 1 for a signal the
  runtime ignores (Node ignores SIGPIPE) or cannot send

#### Scenario: A launcher that is PID 1

- **WHEN** the launcher is PID 1, as in a container with no init, and the binary
  is ended by a signal the runtime names
- **THEN** the launcher sends itself no signal and exits 1

#### Scenario: A keyboard signal is not passed on

- **WHEN** SIGINT or SIGQUIT reaches the launcher's process alone while the
  binary runs
- **THEN** the binary gets no signal and the launcher goes on waiting for it

#### Scenario: A keyboard signal before the binary starts

- **WHEN** SIGINT or SIGQUIT reaches the launcher before it starts the binary,
  on macOS or Linux
- **THEN** the launcher ends by that signal and the run does not go on

#### Scenario: A SIGTERM or SIGHUP to the launcher alone reaches the binary

- **WHEN** SIGTERM or SIGHUP reaches the launcher's process alone, on macOS or
  Linux, while the binary starts or runs
- **THEN** the binary gets that signal

#### Scenario: A binary that cannot be started

- **WHEN** the runtime cannot start the platform binary, as with one that is not
  executable or names no interpreter, under Node, Deno or Bun
- **THEN** stderr is one `cospec: failed to launch <path>: …` line and the
  launcher exits 1
