# Design

## Context

git lets the environment override repository discovery: `GIT_DIR`,
`GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`,
`GIT_ALTERNATE_OBJECT_DIRECTORIES` and `GIT_COMMON_DIR` (the six names of
`GIT_REPO_LOCATION_ENV_VARS` in `core/git-origin.ts`, the pinned dist's copy: a
subset of `git rev-parse --local-env-vars`, which lists more). A hook is run
with the hook repository's location in them. git also exports
`GIT_CONFIG_PARAMETERS` to a hook when the invoking command was
`git -c k=v ...`, and honours the legacy `GIT_CONFIG`; neither is a location
variable, but both change which configuration `git config` reads, so the probe
strips them too. `detectPreCommitHook` asks git two questions about the project
at `cwd` (`git config -z --get-regexp ^hook\..*\.event$`, then
`git rev-parse --git-path hooks/pre-commit`), and both answer for the repository
the variables name, so the probe reports the hook repository's hooks and config.
The `git-hooks.ts` env parameter was only ever used by tests, to empty `PATH`.

## Decisions

1. **Always strip, from whichever environment is given.**
   `env: envForProject(env ?? process.env)`: the six location names through
   `envWithoutGitRepoLocation`, then `GIT_CONFIG_PARAMETERS` and `GIT_CONFIG`
   (`CONFIG_SOURCE_ENV_VARS` in `core/git-hooks.ts`, so the shared helper keeps
   the dist's list). A caller-supplied environment is stripped too: the
   parameter chooses `PATH` and the like, never which repository is read, so
   there is no caller that wants the variables in. Alternative: strip only when
   `env` is undefined. Rejected: a future caller passing `{ ...process.env }`
   would reintroduce the defect silently.
2. **Reuse PR 3's helper, do not add a second list.** The probe imports
   `envWithoutGitRepoLocation` from `core/git-origin.ts`, and adds only its two
   config-source names beside the call. No other module of that file is pulled
   in, and `git-hooks.ts` keeps its synchronous `node:child_process` spawn: the
   doctor check is synchronous and runs under Node too, and `git-origin.ts`'s
   async PATH search is for a probe that mirrors the binary's.
3. **Close the class with an inventory guard.** `git-spawn-inventory.test.ts`
   walks `apps/cli/src` (excluding `vendor/`; `.ts`, `.tsx`, `.mts`, `.js`,
   `.mjs` and `.cjs` as TypeScript) and `scripts/`, finds every spawn of `git`
   (a quoted `git` or `git.exe` program name, an exec-style, `Bun.$` or `sh -c`
   command string, a script's command word after a flag, `&&`, `;`, `|`, a
   backtick or `$(`), and compares the set of `file:role` pairs with the table
   below. A new spawn fails until its row is added, which forces the "which
   repository must it read" question to be answered where the spawn is written.
4. **`check-commit` and the hook entry scripts are not changed.** They run
   inside a hook and must read the hook's own index (`git diff --cached` under
   the hook's `GIT_INDEX_FILE`, during `git commit -a` or hk's partial staging,
   is not the default index). A test pins it so a well-meaning "strip
   everywhere" change fails.
5. **`scripts/mise-tasks/lock --check` strips too.** It reads this repository's
   tracked mise files by `git -C "$ROOT"`, where `ROOT` is derived from the
   script's own location, so under any other repository's hook it would list
   that repository's files. It is a bash script, so it runs
   `env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_OBJECT_DIRECTORY -u GIT_ALTERNATE_OBJECT_DIRECTORIES -u GIT_COMMON_DIR git -C ...`.
   The list is copied, not shared, because a shell script cannot import it; the
   inventory test compares the script's `-u` list with
   `GIT_REPO_LOCATION_ENV_VARS`.

### Inventory of `git` spawns

Searched for `spawn`, `spawnSync`, `execFile`, `exec`, `Bun.spawn`,
`Bun.spawnSync` and `Bun.$` in `apps/cli/src` (vendored OpenSpec bundle
excluded: it is the wrapped binary's own code), and for `git` in every file
under `scripts/`, `hk.pkl` and `mise.toml`.

| #   | Site                                       | Spawns                                                                                        | Reads                                                 | Must read                                      | Strips today   | After this change                                                                                                  |
| --- | ------------------------------------------ | --------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1   | `core/git-hooks.ts` `git()`                | `git config -z --get-regexp`, `git rev-parse --git-path` (sync, `node:child_process`)         | the project doctor examines (`cwd`)                   | the project at `cwd`                           | no             | yes: the six names through `envWithoutGitRepoLocation`, plus `GIT_CONFIG_PARAMETERS` and `GIT_CONFIG` (the defect) |
| 2   | `core/git-origin.ts` `execGit()`           | `git -C <dir> remote get-url origin`                                                          | the directory the root resolver probes                | that directory's repository                    | yes (PR 3)     | unchanged                                                                                                          |
| 3   | `commands/check-commit.ts` `stagedFiles()` | `git diff --cached --name-only`                                                               | the index of the commit in progress                   | the hook's own repository and `GIT_INDEX_FILE` | no, on purpose | unchanged, pinned by test                                                                                          |
| 4   | `scripts/mise-tasks/lock` (`--check`)      | `git -C "$ROOT" ls-files`                                                                     | this repository's tracked `mise.toml` and `mise.lock` | the repository at `ROOT`                       | no             | yes, `env -u` the six variables                                                                                    |
| 5   | `scripts/hooks/check-commit-msg`           | none directly: runs commitlint on the message file and `cospec check-commit`                  | the hook's message file                               | the hook's own repository (through row 3)      | n/a            | unchanged                                                                                                          |
| 6   | `scripts/mise-tasks/agents/sync`           | none: its comment says why it avoids `git rev-parse` (it resolves the root from its own path) | n/a                                                   | n/a                                            | n/a            | unchanged                                                                                                          |

Not git spawns, listed so the search is auditable: `core/openspec.ts`
(`Bun.spawn` of the wrapped binary), `commands/workset.ts` and
`commands/config.ts` (the same, as terminal handovers), `commands/feedback.ts`
(`gh`), `commands/install.ts` (`sh` or `powershell.exe`), and
`core/passthrough-command.ts` (a local `spawn` closure over the wrapped binary).
The wrapped binary runs its own git probe and strips the variables itself
(`GIT_REPO_LOCATION_ENV_VARS` in its `core/store/git.js`); cospec passes it the
environment it was given, as the binary expects.

## Risks / Trade-offs

- Stripping `GIT_DIR` changes what the probe reads only when the variable names
  a different repository than `cwd`. When a hook of the project's own repository
  runs doctor, `GIT_DIR` names the same repository and the answer is unchanged.
- `GIT_CONFIG_PARAMETERS` (the `git -c` settings of the command that ran the
  hook, a `core.hooksPath` or `hook.<name>.event` among them) and `GIT_CONFIG`
  (one file read instead of the project's) are stripped: left in, they would
  decide the probe's answer instead of the project. `GIT_CONFIG_COUNT` with
  `GIT_CONFIG_KEY_<n>`/`GIT_CONFIG_VALUE_<n>`, `GIT_CONFIG_GLOBAL`,
  `GIT_CONFIG_SYSTEM`, `GIT_CONFIG_NOSYSTEM`, `GIT_CEILING_DIRECTORIES`,
  `GIT_DISCOVERY_ACROSS_FILESYSTEM` and `HOME` pass through: they are what a
  person sets (`safe.directory`, say), so their git configuration keeps
  applying, as for any other `git` run from `cwd`.
- The `lock` script's list is a copy of the TypeScript one. The inventory test
  compares them, so drift fails a test rather than a hook.
