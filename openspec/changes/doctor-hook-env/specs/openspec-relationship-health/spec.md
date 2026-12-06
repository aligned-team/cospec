# Spec Delta

## ADDED Requirements

### Requirement: Doctor's git reads target the examined project

`cospec doctor`'s `gate-hooks` check SHALL run `git` without `GIT_DIR`,
`GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`,
`GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_COMMON_DIR`, `GIT_CONFIG_PARAMETERS`
and `GIT_CONFIG`, so a run under another repository's hook reads the project's
own hooks and config. Its finding text, level and remedy SHALL NOT change.

#### Scenario: A hook repository's location does not hide a missing hook

- **WHEN** project A has `hk.pkl` and no pre-commit hook, project B has an
  executable pre-commit hook, and `cospec doctor` runs in A with `GIT_DIR`
  pointing at B's `.git`
- **THEN** it reports the same `gate-hooks` WARNING,
  `hk.pkl is present but git hooks are not installed`, as it does with no
  variable set, in text and in `--json`

#### Scenario: A hook repository's location does not raise a false warning

- **WHEN** project A has `hk.pkl` and an executable pre-commit hook, project B
  has none, and `cospec doctor` runs in A with `GIT_DIR` pointing at B's `.git`
- **THEN** it reports no `gate-hooks` finding

#### Scenario: Each location variable is removed

- **WHEN** the probe runs in a project with `hk.pkl` and no hook, with one of
  the six variables at a time set to a path inside another repository that has a
  hook (a config-based `hook.<name>.event=pre-commit`, a `core.hooksPath` hook,
  or a file hook), including a linked worktree's common directory
- **THEN** the finding is the one the project alone gives, and no spawned `git`
  sees the variable

#### Scenario: A linked worktree is read as itself

- **WHEN** `cospec doctor` runs in a linked worktree whose main checkout holds a
  pre-commit hook, with the main checkout's `GIT_DIR` and `GIT_COMMON_DIR`
  exported
- **THEN** the hook is found through the worktree's own common directory and no
  `gate-hooks` finding is reported

#### Scenario: A hook's git -c settings are not the project's

- **WHEN** project A has `hk.pkl` and no pre-commit hook, and
  `cospec doctor --cwd <A>` runs inside a pre-commit hook of repository B that
  `git -c core.hooksPath=<dir with a hook>` (or
  `-c hook.<name>.event=pre-commit`) started
- **THEN** it reports A's own `gate-hooks` WARNING, and a person's
  `GIT_CONFIG_COUNT` configuration still reaches `git`

### Requirement: Hook-run commands keep the hook's own repository

A command that runs inside a git hook to read the commit in progress,
`cospec check-commit` among them, SHALL keep the `GIT_DIR`, `GIT_WORK_TREE` and
`GIT_INDEX_FILE` the hook exports, so it reads that commit's own index.

#### Scenario: check-commit keeps the hook's own index

- **WHEN** `cospec check-commit` runs inside a repository's `commit-msg` hook,
  with `GIT_INDEX_FILE` naming the index that hook's commit is built from
- **THEN** it reads the staged files of that index, not the repository's default
  index, and the `GIT_DIR` and `GIT_WORK_TREE` the hook exports stay in effect
