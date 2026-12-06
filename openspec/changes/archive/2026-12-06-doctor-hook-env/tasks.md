# Tasks

## 1. Failing tests first

- [x] 1.1 Add the unit rows to `apps/cli/test/unit/core/git-hooks.test.ts` (a
      recording `git` on `PATH`; each location variable at another repository
      over config, `core.hooksPath` and file hooks, main and linked worktree;
      caller env not mutated) and verify that file fails on the unfixed
      `git-hooks.ts` (run it from `apps/cli` with the suite's bun invocation)
- [x] 1.2 Add the end-to-end rows to
      `apps/cli/test/integration/doctor-gate-hooks.test.ts` (the A/B
      reproduction both ways, all six variables, human and `--json`, a linked
      worktree and its common directory) and verify the rows that exercise the
      defect fail on the unfixed probe

## 2. The fix

- [x] 2.1 In `apps/cli/src/core/git-hooks.ts` pass
      `envWithoutGitRepoLocation(env ?? process.env)` to `spawnSync` and update
      the header comment, and verify with the unit file from 1.1, then
      `mise run typecheck`
- [x] 2.2 In `scripts/mise-tasks/lock` run the `ls-files` call under `env -u`
      for the six variables, add
      `apps/cli/test/integration/lock-hook-env.test.ts` (plus its `FS_READERS`
      entry in `apps/cli/test/fixtures/test-scope.ts`), and verify the new file
      fails on the unfixed script and passes after

- [x] 2.3 In `apps/cli/src/core/git-hooks.ts` also remove
      `GIT_CONFIG_PARAMETERS` and `GIT_CONFIG` (a `CONFIG_SOURCE_ENV_VARS` list
      beside the call), keeping `GIT_CONFIG_COUNT` and its keys; add the unit
      rows, the `--cwd`-from-the-hook row and the real `git -c` hook rows, and
      verify they fail without the removal and pass with it (the unit and
      integration files from 1.1 and 1.2)

## 3. Close the class

- [x] 3.1 Add `apps/cli/test/unit/git-spawn-inventory.test.ts` enumerating every
      git spawn (a quoted `git` program name, an exec-style or `Bun.$` command
      line, a script's command word) in `apps/cli/src` and `scripts/` against
      the design's inventory table (and the `lock` script's `-u` list against
      `GIT_REPO_LOCATION_ENV_VARS`), and verify it passes, and fails when a
      spawn is added to a temporary copy
- [x] 3.2 Add `apps/cli/test/integration/check-commit-hook-env.test.ts` pinning
      that `check-commit` reads `GIT_INDEX_FILE` and `GIT_DIR` as the hook
      exports them, and verify it passes on the unchanged `check-commit.ts`

## 4. Guidance and docs

- [x] 4.1 Replace the known-gap sentence in `.agents/shared.md` with the rule (a
      git spawn that reads a directory other than the hook's own repository
      strips the location variables through `envWithoutGitRepoLocation`;
      `check-commit` and the hook entry scripts keep them; the inventory test
      lists every spawn), run `mise run agents:sync`, and verify with
      `mise run agents:check`
- [x] 4.2 Grep `apps/docs` and `docs` for `gate-hooks` and any sentence saying
      the probe inherits the environment, correct what claims it, and record the
      grep output in the verification ledger. The archive commit follows this
      one
