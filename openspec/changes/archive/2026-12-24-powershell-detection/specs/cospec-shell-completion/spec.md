# Spec Delta

## ADDED Requirements

### Requirement: PSModulePath on Windows means PowerShell only with a per-user folder

On Windows, `PSModulePath` SHALL show PowerShell only when one of its entries is
an absolute `PowerShell\Modules` or `WindowsPowerShell\Modules` folder outside
Program Files. Off Windows, any non-empty value SHALL show PowerShell.

#### Scenario: cmd.exe is not taken for PowerShell

- **WHEN** `cospec completion install` runs on Windows with `SHELL` unset and
  `PSModulePath` holding only Program Files and Windows directory folders
- **THEN** it exits 1, stderr names `cospec completion install <shell>` and says
  cmd.exe has no completion support, and no file is written

#### Scenario: A PowerShell session on Windows is detected

- **WHEN** `cospec completion` runs on Windows with `SHELL` unset and
  `PSModulePath` holding a per-user `WindowsPowerShell\Modules` (5.1) or
  `PowerShell\Modules` (7) folder, on the profile drive, under OneDrive or on a
  network share
- **THEN** the PowerShell script is printed and the command exits 0

## MODIFIED Requirements

### Requirement: Completion shell resolution and its refusals

Every completion spelling given no shell SHALL detect it from the basename of
`$SHELL`, stripping a leading `-`, or resolve `powershell` when `$SHELL` is
unset and `PSModulePath` shows PowerShell, never forking to probe its parent. A
shell argument SHALL be case-insensitive. An undetectable or unsupported shell
SHALL exit 1 naming the supported shells and the explicit
`cospec completion <shell>` form. `--json` on any completion spelling SHALL exit
1 with a one-document error envelope.

#### Scenario: Shell is detected from the environment

- **WHEN** `cospec completion` runs with `SHELL=/bin/zsh`
- **THEN** the zsh script is printed and the command exits 0

#### Scenario: An unsupported shell is named, not guessed

- **WHEN** `cospec completion` runs with `SHELL=/bin/tcsh`
- **THEN** the command exits 1, names bash, zsh, fish and powershell as
  supported, and prints no script
- **AND WHEN** `cospec completion install` runs with `SHELL=/bin/tcsh`
- **THEN** it exits 1 naming the same four shells, and writes nothing

#### Scenario: JSON is refused for a shell script

- **WHEN** `cospec completion zsh --json` is invoked
- **THEN** the command exits 1 emitting exactly one JSON error document and no
  shell script

#### Scenario: PowerShell is detected when no shell variable is set

- **WHEN** `cospec completion` runs off Windows with `SHELL` unset and
  `PSModulePath` set
- **THEN** the PowerShell script is printed and the command exits 0

#### Scenario: Shell argument is case-insensitive

- **WHEN** `cospec completion ZSH` runs
- **THEN** it prints the zsh script exactly as `cospec completion zsh` does
