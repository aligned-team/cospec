# Design

## Context

`detectShell` never gets the platform. Per Microsoft's `about_PSModulePath`, the
machine-wide value on Windows holds only Program Files and `$PSHOME` folders. A
running PowerShell prefixes `<Documents>\PowerShell\Modules` (7) or
`<Documents>\WindowsPowerShell\Modules` (5.1). Those Windows values come from
the documentation; none was observed on a Windows machine.

## Decisions

- `detectShell(env, platform)` stays pure and both inputs are required, so the
  Windows rows are unit tests on every system. `$SHELL` is read first, as
  before.
- On `win32` an entry counts when, lowercased, with `/` read as `\` and a
  trailing `\` dropped, it is absolute (`x:\` or `\\server`), ends in
  `\powershell\modules` or `\windowspowershell\modules`, and is not under
  Program Files.
- This is OpenSpec 2.0.0's rule, read as text, with two narrowings. An
  unexpanded `%ProgramFiles%\...` entry is not absolute. Program Files is
  matched by name on any drive as well as by the `ProgramFiles`,
  `ProgramFiles(x86)` and `ProgramW6432` variables, since SQL Server adds a
  `PowerShell\Modules` folder that can sit on another drive.
- The Windows directory is not excluded. Its `WindowsPowerShell\v1.0\Modules`
  does not have the shape, and the exclusion would only drop the LocalSystem
  account's real session.
- The difference from the pinned binary is documented on
  `concepts/how-it-relates-to-openspec.md` and held by a contract test that
  fails when the pin changes its answer. `parity/exceptions.yaml` lists
  capabilities never implemented, which this is not.

## Rejected

- Asking the parent process: the spec forbids the spawn.
- Reading `PROMPT` or `ComSpec`: neither separates cmd.exe from PowerShell.
- Dropping detection on Windows: real sessions would lose it.
- Prompting before the edit: a new interaction, useless in scripts.

## Risks

- cmd.exe started from PowerShell is read as PowerShell. So is cmd.exe under a
  User-scope or Machine-scope `PSModulePath` that holds such a folder outside
  Program Files.
- A User-scope value or a `powershell.config.json` without that folder leaves a
  real session undetected. The refusal names the explicit form.

## Operational surface

No service, socket, secret or connection. The change reads `SHELL`,
`PSModulePath` and the three `ProgramFiles` variables from cospec's own
environment and spawns nothing. It applies to every install method on Windows,
Windows PowerShell 5.1 and PowerShell 7 alike.
