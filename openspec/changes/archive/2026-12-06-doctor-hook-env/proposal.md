# Proposal

## Why

`cospec doctor`'s `gate-hooks` probe (`apps/cli/src/core/git-hooks.ts`) spawns
`git` with the inherited environment. Under another repository's git hook, git
exports that repository's location (`GIT_DIR`, `GIT_WORK_TREE`,
`GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`,
`GIT_COMMON_DIR`), and each of those overrides where `git config` and
`git rev-parse --git-path` look. The probe then reads the hook repository's
hooks and config instead of the project doctor is examining.

A reviewer reproduced it: project A has an `hk.pkl` and no pre-commit hook,
project B has an executable `pre-commit`. In A, `cospec doctor` warns "hk.pkl is
present but git hooks are not installed", but `GIT_DIR=<B>/.git cospec doctor`
prints no `gate-hooks` finding. The finding is wrong in both directions: a hook
repository that has a hook silences the warning for a project that has none, and
one that has none raises it for a project that does.

The `store-suggestion` change (archived in this base) added
`envWithoutGitRepoLocation` in `core/git-origin.ts`, and recorded this probe in
`.agents/shared.md` as a known gap rather than a decision. This change closes
it, and audits every other `git` spawn so the class is closed, not just the one
instance.

## What Changes

- `detectPreCommitHook` runs every `git` call without the six
  repository-location variables (`envWithoutGitRepoLocation`, the pinned dist's
  subset of `git rev-parse --local-env-vars`) and without the two config-source
  variables `GIT_CONFIG_PARAMETERS` and `GIT_CONFIG`, removed from whichever
  environment it is given, so it always reads the project at `cwd`. `git` is
  still found on the caller's `PATH`, and the other variables (`HOME`,
  `GIT_CONFIG_COUNT`/`_KEY_<n>`/`_VALUE_<n>`, `GIT_CONFIG_GLOBAL`,
  `GIT_CEILING_DIRECTORIES`) pass through unchanged.
- Every other `git` spawn in `apps/cli/src` and `scripts/` is inventoried in
  `design.md` with what it reads, which repository it must read, and whether it
  strips the variables. The only one that read another directory's repository
  with the inherited environment besides the probe is `scripts/mise-tasks/lock`
  (`git -C "$ROOT" ls-files`): it now runs without the variables too.
- `cospec check-commit` (`git diff --cached`) and the hook entry script
  `scripts/hooks/check-commit-msg` run inside a hook and read the hook's own
  repository and index: they keep the inherited environment, and a test pins
  that. A guard test enumerates the `git` spawn sites in `apps/cli/src` and
  `scripts/`, so a new one fails until it is classified.
- `.agents/shared.md` states the rule in place of the known-gap sentence, then
  `mise run agents:sync`. `docs/architecture.md` and `apps/docs` name no
  `gate-hooks` detail today (checked by grep), so they are touched only where a
  sentence there claims the probe inherits the environment.
- Non-goals: honouring `hook.<name>.enabled=false`, changing `hk.pkl`, changing
  what `check-commit` reads, and any change to the finding text, level or
  remedy.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-relationship-health`: no existing requirement or scenario changes.
  Doctor's existing requirement already says its own checks target the selected
  root and is at the 500-character limit, so the corrected behavior is one new
  requirement beside it (ADDED), with its scenarios, instead of a lengthened
  MODIFIED one. No living spec describes the `gate-hooks` check itself; this is
  the capability that owns doctor's own checks.

## Impact

- `apps/cli/src/core/git-hooks.ts` (the env passed to `spawnSync`, header
  comment).
- `scripts/mise-tasks/lock` (the `git -C "$ROOT" ls-files` call).
- Tests: `apps/cli/test/unit/core/git-hooks.test.ts`,
  `apps/cli/test/integration/doctor-gate-hooks.test.ts`, a new
  `apps/cli/test/unit/git-spawn-inventory.test.ts` (the guard) and the
  `check-commit` pin in
  `apps/cli/test/integration/check-commit-hook-env.test.ts`.
- `.agents/shared.md`, `CLAUDE.md` and `AGENTS.md` (via `agents:sync`).
- No flag, exit code, JSON key or finding text changes, so no `apps/docs` page
  changes.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
