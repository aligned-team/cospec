# Spec Delta

## ADDED Requirements

### Requirement: cospec colours only what a terminal shows

cospec SHALL add ANSI colour codes to its own output only when the stream that
text is written to is a terminal, `--no-color` is absent, and `NO_COLOR` is
unset or empty. The findings report and `view` SHALL follow this one rule. The
rule SHALL NOT change the text apart from the codes, any `--json` document, or
an exit code.

#### Scenario: A redirected report has no colour codes

- **WHEN** `validate`, `apply`, `archive`, `sync-specs` or `view` runs with
  stdout and stderr redirected or piped and `NO_COLOR` unset
- **THEN** neither stream contains an escape character

#### Scenario: A terminal keeps its colour

- **WHEN** one of those commands writes to a terminal without `--no-color` and
  with `NO_COLOR` unset or empty
- **THEN** its output is coloured

#### Scenario: The stream the text is written to decides

- **WHEN** one of those commands writes to stdout
- **THEN** its output is coloured when stdout is a terminal, even with stderr
  redirected to a file, and plain when stdout is redirected to a file, even with
  stderr on a terminal

#### Scenario: The flag and the variable turn colour off on a terminal

- **WHEN** one of those commands writes to a terminal under `--no-color` or a
  non-empty `NO_COLOR`
- **THEN** its output has no colour codes
