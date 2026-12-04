# Verification

## 1. Config-based hooks are recognised [critical]

- [x] 1.1 @regression (agent) `cospec doctor --json` in a repo with `hk.pkl` and `hook.hk-pre-commit.event`/`.command` config (empty `.git/hooks`), in the main checkout and in a linked worktree; fails with the old `checkGateHooks`, passes after -> no `gate-hooks` finding in either; the two config rows (main, worktree) and the hooksPath row failed on the original doctor.ts, all 5 pass after
- [x] 1.2 @unit (agent) `detectPreCommitHook` over real temp repos: config event, config event on a hook name containing a space, other event only, none -> installed via config, installed via config, not installed, not installed (13 unit tests pass)

## 2. Legacy, hooksPath and worktree hooks

- [x] 2.1 @integration (agent) doctor with an executable `.git/hooks/pre-commit`, and with `core.hooksPath` pointing at a directory holding an executable pre-commit -> no `gate-hooks` finding for either
- [x] 2.2 @unit (agent) non-executable hook, `.git/hooks` ignored when `core.hooksPath` points elsewhere, linked worktree sharing the main hooks dir -> not installed, not installed, installed via file

## 3. Failure paths

- [x] 3.1 @integration (agent) doctor with `hk.pkl` and no hooks of any kind -> WARNING `hk.pkl is present but git hooks are not installed` still fires
- [x] 3.2 @unit (agent) git absent (empty PATH) -> legacy file fallback result (not installed, then installed via file once executable); a garbage `.git` file -> error result `git config exited <status>`

## 4. Docs

- [x] 4.1 @manual (agent) `grep -ri 'gate-hooks\|hk install' apps/docs` -> no page owns the check, so no docs change -> grep over apps/docs and docs found no gate-hooks, hk install or .git/hooks mention; no docs, shared.md or architecture.md change needed
