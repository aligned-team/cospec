# Spec Delta

## ADDED Requirements

### Requirement: Opt-out switches accept both prefixes under one rule

The opt-out switches `NO_UPDATE_CHECK`, `NO_AUTO_CONFIG` and `NO_COMPLETIONS`
SHALL each be accepted as `COSPEC_<NAME>` and `OPENSPEC_<NAME>` through one
reader, either spelling being on turning the switch on. `OPENSPEC_<NAME>` SHALL
have exactly the effect the pinned OpenSpec binary gives that value;
`COSPEC_<NAME>` SHALL be on when set to a non-empty value other than `0`.
`install` SHALL honour `NO_AUTO_CONFIG` under both on every shell, PowerShell
included. `WRAPPED_ENV` is unchanged.

#### Scenario: Either prefix switches auto-configuration off

- **WHEN** `cospec completion install zsh` runs with `COSPEC_NO_AUTO_CONFIG=1`,
  and again with `OPENSPEC_NO_AUTO_CONFIG=1`
- **THEN** each run writes the script, leaves `~/.zshrc` unmodified, and prints
  the lines to add

#### Scenario: Either prefix silences the tip

- **WHEN** a command runs on a terminal against a fresh config dir with
  `COSPEC_NO_COMPLETIONS=1`, and again with `OPENSPEC_NO_COMPLETIONS=1`
- **THEN** no tip is printed and the config is not read

#### Scenario: Empty and zero are off for every switch

- **WHEN** `COSPEC_NO_AUTO_CONFIG` or `COSPEC_NO_COMPLETIONS` is set to the
  empty string or `0`, or `OPENSPEC_NO_AUTO_CONFIG` or `OPENSPEC_NO_COMPLETIONS`
  is, and the other prefix of that switch is unset
- **THEN** the reader reports it off (`OPENSPEC_NO_UPDATE_CHECK` is the one
  spelling that is on for these values; see the `version-report` capability)

#### Scenario: A set switch never turns off

- **WHEN** one prefix of a switch holds `0` and the other holds `1`
- **THEN** the reader reports it on

#### Scenario: The OPENSPEC spelling follows OpenSpec's rule

- **WHEN** `OPENSPEC_NO_AUTO_CONFIG` or `OPENSPEC_NO_COMPLETIONS` is set to
  `true`, `yes`, `2` or ` 1`, and the `COSPEC_` spelling is unset; or
  `OPENSPEC_NO_UPDATE_CHECK` is set to any value
- **THEN** the first two are off, as the binary reads them only as exactly `1`,
  so the rc file is edited and the tip can show, and the third is on, as the
  binary reads any defined value

#### Scenario: The OPENSPEC spelling also covers the PowerShell profile

- **WHEN** `cospec completion install powershell` runs with
  `OPENSPEC_NO_AUTO_CONFIG=1`, and again with `COSPEC_NO_AUTO_CONFIG=1`
- **THEN** each run writes the script and leaves the profile unmodified, as
  `main` does, although OpenSpec's PowerShell installer would edit it for the
  first

#### Scenario: The wrapped environment is unchanged

- **WHEN** the wrapped binary is spawned
- **THEN** `WRAPPED_ENV` carries the same keys and values as before this change

## MODIFIED Requirements

### Requirement: A one-shot completion tip

After a command's own output, cospec SHALL print
`Tip: Run 'cospec completion install' for shell completions` once on stderr,
preceded by a blank line, recording it first as `completionTipSeen: true` in the
wrapped binary's global `<config dir>/openspec/config.json` by an atomic,
owner-only rewrite that re-reads the file and changes only that key. A missing
config SHALL count as empty; invalid JSON or a non-object root SHALL be left
unmodified and not tip; a failed write SHALL not tip.

#### Scenario: The tip shows once on a terminal

- **WHEN** a cospec command runs on a terminal with `CI` unset against a fresh
  config dir, and then runs again
- **THEN** the first run prints the tip on stderr after its own output and
  records `completionTipSeen: true`, and the second run prints nothing extra

#### Scenario: The tip never shows where nobody reads it

- **WHEN** a command runs with `--json`, with `CI=true`, with
  `OPENSPEC_NO_COMPLETIONS=1` or `COSPEC_NO_COMPLETIONS=1`, with stderr piped,
  as `completion`, as `__complete`, or as `help`
- **THEN** no tip is printed

#### Scenario: A parse refusal never tips, forwarded commands included

- **WHEN** a command runs on a terminal against a fresh config dir and ends in a
  parse refusal: `completion zsh --bogus`, an unknown command, or a forwarded
  command's own refusal such as `schemas --bogus` (exit 1,
  `error: unknown option '--bogus'` on stderr)
- **THEN** no tip is printed, and the config is not created or modified

#### Scenario: A deferred run keeps the tip owed

- **WHEN** a command runs with `--json`, or with stderr piped, against a fresh
  config dir
- **THEN** the config is not created or modified, and a later terminal run
  prints the tip

#### Scenario: The config write preserves other keys

- **WHEN** the tip is recorded over a config holding `{"telemetry": {...}}`
- **THEN** the file keeps its other keys and gains `completionTipSeen: true`,
  and a config whose root is an array is not modified

#### Scenario: An installed completion retires the tip silently

- **WHEN** the shell's script is installed and a command runs on a terminal
- **THEN** no tip is printed and `completionTipSeen` is recorded

#### Scenario: Config directory resolution

- **WHEN** the tip config path is resolved
- **THEN** the config dir is `$XDG_CONFIG_HOME`, else `%APPDATA%` on Windows,
  else `~/.config`

#### Scenario: Deferred runs leave the config unmodified

- **WHEN** `--json` was given, the command is `completion` (any subcommand),
  `help` or a hidden command, or stderr is not a terminal
- **THEN** the tip does not print and the config is left unmodified, so the tip
  stays owed

#### Scenario: Opted-out environments never read the config

- **WHEN** `CI` is set to anything but `''`, `false`, `0`, `no` or `off`
  (trimmed, case-insensitive), or `COSPEC_NO_COMPLETIONS` is set to a non-empty
  value other than `0`, or `OPENSPEC_NO_COMPLETIONS` is exactly `1`
- **THEN** the tip does not print and the config is not read

#### Scenario: Undetectable shell records without printing

- **WHEN** the shell is undetected or unsupported, or its script is already
  installed
- **THEN** the flag is recorded and the tip is not printed

#### Scenario: No tip after help, refusals or unknown commands

- **WHEN** the run was a help request, a parse refusal or an unknown command
- **THEN** no tip prints
