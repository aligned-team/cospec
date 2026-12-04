# Verification

## 1. Config-based hooks are recognised [critical]

- [ ] 1.1 @regression (agent) `cospec doctor --json` in a repo with `hk.pkl` and `hook.hk-pre-commit.event`/`.command` config (empty `.git/hooks`), in the main checkout and in a linked worktree; fails with the old `checkGateHooks`, passes after -> no `gate-hooks` finding in either
- [ ] 1.2 @unit (agent) `detectPreCommitHook` over real temp repos: config event, other event only, none -> installed via config, not installed, not installed

## 2. Legacy, hooksPath and worktree hooks

- [ ] 2.1 @integration (agent) doctor with an executable `.git/hooks/pre-commit`, and with `core.hooksPath` pointing at a directory holding an executable pre-commit -> no `gate-hooks` finding
- [ ] 2.2 @unit (agent) non-executable hook, `.git/hooks` ignored when `core.hooksPath` points elsewhere, linked worktree sharing the main hooks dir -> results follow git's resolution

## 3. Failure paths

- [ ] 3.1 @integration (agent) doctor with `hk.pkl` and no hooks of any kind -> the existing `gate-hooks` WARNING (`hk.pkl is present but git hooks are not installed`) still fires
- [ ] 3.2 @unit (agent) git absent (empty PATH) -> legacy file fallback result; broken `.git` -> error result carrying the git exit status

## 4. Docs

- [ ] 4.1 @manual (agent) `grep -ri 'gate-hooks\|hk install' apps/docs` -> no page owns the check, so no docs change
