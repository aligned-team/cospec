# Spec Delta

## ADDED Requirements

### Requirement: A config prompt on an unreadable stdin is cancelled

As the exception to the handover's inherited stdin and unchanged exit code, on
macOS and Linux a `config profile` or `config reset --all` whose stdin cannot be
read SHALL NOT hand that stdin to the child: the picker SHALL get none and the
reset SHALL run piped. A prompt cancelled for it SHALL exit `130` when stdin is
a directory, else `1`, with one line on stderr naming the failure.

#### Scenario: A stdin that cannot be read cancels the reset

- **WHEN** `cospec config reset --all` runs on macOS or Linux with stdin a
  directory, or a file, pipe or terminal opened for writing only
- **THEN** the run ends without input, the global config is unchanged, no
  process is left, stderr is one line `cospec: cannot read stdin: …`, and the
  exit code is `130` with the cancelled prompt on stdout for a directory, else
  `1` with nothing on stdout

#### Scenario: An input that fails after the answer changes nothing

- **WHEN** the forwarded stdin of `cospec config reset --all` fails after the
  confirm has taken a whole answer
- **THEN** the answer stands, with the exit code and output it has on an input
  that does not fail, and no failure line

#### Scenario: The profile picker with an unreadable stdin is cancelled

- **WHEN** `cospec config profile` runs on macOS or Linux with stdout a terminal
  and a stdin that cannot be read
- **THEN** the picker is cancelled, the global config is unchanged, stderr names
  the failure in one `cospec: cannot read stdin: …` line, and the exit code is
  `130` for a directory, else `1`
