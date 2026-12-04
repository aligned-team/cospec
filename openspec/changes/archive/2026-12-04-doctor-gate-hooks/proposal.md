# Proposal

## Why

`cospec doctor`'s `gate-hooks` check warns that "hk.pkl is present but git hooks
are not installed" whenever `.git/hooks/pre-commit` is not a file. That is the
wrong test. hk 2.x with git 2.54 or newer installs hooks through config
(`hook.hk-pre-commit.event` plus `.command`) and leaves `.git/hooks` empty; in a
linked worktree `.git` is a file, so the joined path can never exist; and
`core.hooksPath` is ignored.

The result is a false WARNING in every correctly wired repository of those
kinds, and its remedy (`hk install --mise`) is a no-op, so the warning can never
be cleared (issue #97).

## What Changes

- Add `apps/cli/src/core/git-hooks.ts` exporting
  `detectPreCommitHook(cwd, env?)`. It asks git, through `node:child_process` so
  it runs under Node as well as Bun: first whether any `hook.<name>.event`
  config value is `pre-commit`, then whether the path from
  `git rev-parse --git-path hooks/pre-commit` is executable. That path honours
  linked worktrees and `core.hooksPath`.
- When git is absent (ENOENT) the helper falls back to the legacy
  `.git/hooks/pre-commit` file check. A git failure becomes an error result; any
  other spawn error propagates.
- `checkGateHooks` in `doctor.ts` keeps its early returns and the existing
  warning text for the no-hooks case, and uses the helper. An error result is
  reported as a WARNING that says the hook state could not be determined.
- Non-goals: honouring `hook.<name>.enabled=false`, and changing `hk.pkl` or the
  mise templates.

## Capabilities

### New Capabilities

### Modified Capabilities

No living spec describes the `gate-hooks` check, so the spec was not wrong; only
the implementation was.

## Impact

- `apps/cli/src/commands/doctor.ts` (`checkGateHooks`, header comment).
- New `apps/cli/src/core/git-hooks.ts`.
- New tests `apps/cli/test/unit/core/git-hooks.test.ts` and
  `apps/cli/test/integration/doctor-gate-hooks.test.ts`.
- No `apps/docs` page describes `gate-hooks` detection, so there is no docs
  change.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
