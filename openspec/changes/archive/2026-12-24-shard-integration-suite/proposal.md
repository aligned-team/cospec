# Proposal

## Why

A CI run on `main` takes 40 to 80 minutes, because `ci-bun` runs the whole
integration suite on one runner after every other gate. The contract suite is
split across runners already, and its slices are uneven enough that the slowest
takes 10 to 17 minutes. A run should take ten minutes or less.

## What Changes

- `.github/workflows/ci.yml`: the integration suite leaves `ci-bun` and joins
  the contract suite in the sharded job, renamed from `ci-contract` to
  `ci-suites`, which has eight shards instead of four. bun cuts both suites by
  one set of recorded per-file durations, kept in the Actions cache under
  `suite-timings-*`. `ci-gate` requires `ci-suites` to succeed, as it required
  `ci-contract`.
- `.github/actions/setup-tests/action.yml` (new): the setup `ci-bun` and
  `ci-suites` share: mise, `bun install`, and fish and zsh with the check that
  they are there.
- `apps/cli/test/fixtures/run-changed.ts`: the selected files of every named
  suite run in one `bun test` instead of one per suite, so a pull request's
  shards balance both suites together, as `main`'s do.
- `CONTRIBUTING.md`, `.agents/shared.md` (synced into `CLAUDE.md` and
  `AGENTS.md`), and the comment in `apps/cli/mise.toml` describe the new split.

## Impact

- Every test still runs: a push to `main` and the merge queue run both suites
  whole, a pull request what it reaches, and no test is removed or skipped.
- `ci-gate`, the required check, keeps its name. No secret or permission
  changes.
- A run uses four more runners at once, for less time each.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [x] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
