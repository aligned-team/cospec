# Proposal

## Why

On Windows, `cospec completion install` run from cmd.exe edits the PowerShell
profile ([#147](https://github.com/aligned-team/cospec/issues/147)). Shell
detection takes any non-empty `PSModulePath` for PowerShell when `$SHELL` is
unset, and Windows sets that variable machine-wide, so cmd.exe has it too. The
pinned OpenSpec 1.17.0 does the same. OpenSpec 2.0.0 fixed it.

## What Changes

- On Windows, `PSModulePath` means PowerShell only when one of its entries is an
  absolute per-user `PowerShell\Modules` or `WindowsPowerShell\Modules` folder
  outside Program Files. Off Windows any non-empty value still does.
- From cmd.exe, a completion command given no shell (print, `generate`,
  `install`, `uninstall`) exits 1 and writes nothing. It exited 0 before. The
  refusal names the explicit form and says cmd.exe has no completion support.
- The completion tip is not printed from cmd.exe and is recorded as seen, as for
  any undetectable shell.
- An explicit shell, a PowerShell session, a set `$SHELL` and every other system
  behave as before.
- A profile that an earlier install edited by mistake is removed with
  `cospec completion uninstall powershell`.
- Known limit: cmd.exe started from PowerShell inherits the session's value and
  is still read as PowerShell.
- The docs state the rule, its limits and the difference from OpenSpec 1.17.0.

## Capabilities

### New Capabilities

### Modified Capabilities

- `cospec-shell-completion`: when `PSModulePath` means PowerShell.

## Impact

- `apps/cli/src/commands/completion.ts` (`detectShell`, `resolveShell`, `run`),
  `apps/cli/src/cli.ts` (the completion tip's caller) and
  `apps/cli/src/core/command-table.ts` (the completion help note).
- Unit tests of the completion command, and a new contract test that compares
  detection with the pinned binary's.
- `apps/docs`: `guide/installation.md`, `reference/commands.md`,
  `concepts/how-it-relates-to-openspec.md`.
- No dependency, JSON key or generated file changes.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
