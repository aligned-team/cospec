# Proposal

## Why

`scripts/install/install.ps1` reads the CPU through the bare
`[System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture` type. On
Windows PowerShell 5.1 that name can bind to a copy of the type where the
property comes back empty, which upstream OpenSpec hit as `unsupported CPU .`
and fixed in 1.17.0 (#2222). cospec's installer has the same binding, its
fallback reads the process-scoped `PROCESSOR_ARCHITECTURE` (wrong for an x64
shell on Windows on Arm), and CI never runs it under 5.1: both `ci-install-ps1`
and `smoke-windows` use `shell: pwsh`, although the docs promise Windows
PowerShell 5.1 support.

The three opt-out switches are also inconsistent. `COSPEC_NO_UPDATE_CHECK`
disables `version --check` for any value but empty and `0`, while
`OPENSPEC_NO_COMPLETIONS` and `OPENSPEC_NO_AUTO_CONFIG` only count when exactly
`1`, and `OPENSPEC_NO_UPDATE_CHECK` (which OpenSpec honors for any defined
value) is ignored, so a drop-in user's air-gap setting still triggers a registry
request. Each switch has a separate reader, and only one prefix is accepted for
each.

## What Changes

- `install.ps1` detects the CPU as upstream 1.17.0 does: the
  `mscorlib`-qualified `RuntimeInformation` type inside a `try` that yields
  `$null` on failure, then the Machine-scoped `PROCESSOR_ARCHITECTURE` when that
  is empty (it names the OS CPU even for an x64 shell on Arm), then the existing
  `X64|AMD64` and `Arm64` mapping.
- CI runs the installer's Pester tests under Windows PowerShell 5.1
  (`shell: powershell`) as well as `pwsh`, and `smoke-windows` runs
  `install.ps1` once under 5.1.
- `NO_UPDATE_CHECK` (`version --check`), `NO_AUTO_CONFIG` (completion install rc
  edit) and `NO_COMPLETIONS` (the completion tip) are each accepted as
  `COSPEC_<NAME>` and `OPENSPEC_<NAME>`, through one reader in `core/`.
- Two rules, one per spelling, both inside the one reader. `OPENSPEC_<NAME>` has
  exactly the effect the pinned 1.17.0 binary gives the value, so a migrating
  user's environment behaves unchanged: `NO_UPDATE_CHECK` is on for any defined
  value (`0` and the empty string included), `NO_AUTO_CONFIG` and
  `NO_COMPLETIONS` only for exactly `1`. One deliberate superset: the binary's
  PowerShell installer makes no `NO_AUTO_CONFIG` check, and cospec's `install`
  still honours `OPENSPEC_NO_AUTO_CONFIG=1` on the PowerShell profile as it does
  on zsh and bash, so no rc edit a user could stop before this change comes
  back. `COSPEC_<NAME>` is cospec's own rule for all three: on when set,
  non-empty and not `0`, which is `COSPEC_NO_UPDATE_CHECK`'s rule today, so no
  value that turns a `COSPEC_` switch on turns it off. Either spelling being on
  turns the switch on. The two prefixes therefore have different truthiness,
  documented once on `guide/installation.md`.
- The wrapped binary's own environment (`WRAPPED_ENV`) keeps exactly what it
  sets today.
- Each switch is documented once, on the page that owns it, with the rule stated
  once.

## Capabilities

### Modified Capabilities

- `standalone-install`: the installer's architecture detection and its CI
  coverage on Windows PowerShell 5.1.
- `version-report`: `version --check` honors both prefixes, each under its own
  rule.
- `cospec-shell-completion`: the auto-config and tip switches honor both
  prefixes, each under its own rule, and the reader's contract.

## Impact

- `scripts/install/install.ps1` and
  `scripts/install/test/install-ps1.Tests.ps1`.
- `.github/workflows/ci.yml` (`ci-install-ps1`) and
  `.github/workflows/release.yml` (`smoke-windows`).
- `apps/cli/src/commands/version.ts` (`registryUrl`),
  `apps/cli/src/core/completion-tip.ts`,
  `apps/cli/src/core/completions/install.ts`, one new reader module under
  `apps/cli/src/core/`, and the `version --check` command-table description.
- Tests: `test/unit/commands/version.test.ts`,
  `test/unit/core/completion-tip.test.ts` (its `OPENSPEC_` rows stay exact-`1`),
  `test/unit/core/completion-install.test.ts`, a unit test for the reader,
  `test/unit/core/opt-out-readers.test.ts` (no second reader in `src`),
  `test/unit/docs/opt-out-docs.test.ts` (each switch documented once),
  `test/unit/install-ps1-ci.test.ts` and
  `test/integration/opt-out-switches.test.ts`.
- Docs: `apps/docs/guide/installation.md`, `apps/docs/reference/commands.md`,
  `docs/release.md` (`smoke-windows` installs under both shells);
  `.agents/shared.md` (the one-reader rule, synced to `CLAUDE.md` and
  `AGENTS.md`).

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [x] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
