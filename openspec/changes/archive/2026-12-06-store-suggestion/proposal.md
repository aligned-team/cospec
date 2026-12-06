# Proposal

## Why

OpenSpec 1.16.0 (upstream #2077) made the no-root error helpful. When a command
finds no OpenSpec root and stores are registered, the binary reads the
repository's `origin` remote. If the repository name matches a registered store,
the error names that store and the two ways to select it. cospec resolves the
operating root natively and throws before it spawns the wrapped binary, so the
1.17.0 pin did not bring this behaviour with it. Someone who moves from
`openspec` 1.17 to cospec gets the old generic list of store ids where the
binary would have named the store they meant.

The port has to be safe inside git hooks. cospec runs under hk, and a hook
exports `GIT_DIR`, `GIT_INDEX_FILE` and other variables that point git at the
hook's repository. A probe that inherits them would read the wrong `origin` and
suggest the wrong store. Upstream removes those variables before it probes, and
cospec must do the same.

## What Changes

- **The no-root error names the matching store.** Stores must be registered, and
  no `--store`, qualifying root or `defaultStore` may resolve. cospec then reads
  `git -C <invocation directory> remote get-url origin`. It takes the last path
  segment of the URL and drops a trailing `.git`. It kebab-cases that name as
  upstream's `toKebabCase` does (`MyProject` becomes `my-project`). When the
  result is a registered store id, the `no_root_with_registered_stores` error
  carries upstream's suggestion message and fix:
  `This repo's origin name matches the registered store "<id>". To use it, rerun with --store <id>, or add "store: <id>" to openspec/config.yaml so every command here uses it.`
  The fix reads
  `Rerun with --store <id>, or add "store: <id>" to openspec/config.yaml.`
  Neither sentence names a bare `openspec` command, so cospec prints both
  verbatim. With no match, the error keeps today's text, which lists the
  registered ids and says `cospec init`.
- **It suggests, it never selects.** The precedence does not change: `--store`,
  then the nearest root, then `defaultStore`, then the error. A matching
  `origin` never redirects a command to a store. Repositories from two orgs can
  share a name, and a basename is not enough to justify writing to a store. Git
  runs only on this failure path. It never runs when a root resolves or when no
  store is registered.
- **The git probe is about the target directory, and it never fails the
  command.** The probe's environment drops `GIT_DIR`, `GIT_WORK_TREE`,
  `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`
  and `GIT_COMMON_DIR`. A run inside another repository's hook therefore reads
  the invocation directory's `origin`. If git is absent, the directory is not a
  repository, there is no `origin`, or the name does not parse, the probe
  answers "no suggestion" and prints nothing. Upstream's limits apply: a
  15-second timeout with `SIGKILL` and a 16 MiB output buffer. A probe that hits
  either limit gives no suggestion and emits upstream's
  `OpenSpecGitProbeWarning` where the binary's reaches stderr (every `--json`
  run; in text mode `context` and `doctor` only: the other commands' failure
  path ends the process first, so `cospec list` prints none, as `openspec list`
  prints none). A git that ends by a signal is no suggestion either, and `git`
  is found as `execvp` finds it, on Bun as on Node: each PATH entry's `git` in
  order (an empty or `.` entry is `./git` of the current directory), moving past
  a `git` that cannot start (`ENOENT`, `ENOTDIR`, `EACCES`: a script with a
  missing or non-executable interpreter) and stopping at any other failure.
  Every relative, empty or `.` entry is read against the directory being probed,
  where the binary runs, never against cospec's own current directory, so
  `--cwd <target>` never runs the invocation directory's `git`; the `git` the
  probe starts runs in that directory too, with the `PWD` a shell's `cd` would
  give the binary (the inherited one untouched, or `--cwd`'s path as given) and
  the invoking shell's environment alone (no `.env` from the invocation
  directory), so a wrapper that re-executes `git` or a `#!/usr/bin/env` shebang
  resolves its own PATH search there and never runs a file planted in the
  invocation directory (design D9 lists every input of the spawn against the
  binary's); an entry at least `PATH_MAX` long is skipped as libuv skips it.
  Every failure of the probe's spawn, whatever its errno, means "no suggestion",
  exactly as upstream's `gitProbe` treats it (the binary is the oracle, so the
  mapping is not a swallowed error). The scratch run that asks the binary for an
  argv parse refusal runs with an empty store registry, so a forward command
  probes `origin` once, and the refusal is decided before the probe, so an argv
  the binary refuses (`schemas --bogus`) makes no `git` call and never waits for
  a wedged one.
- **The probe runs where the binary spawns git, and nowhere else.** For every
  command path of the command table, in a valid argv and in each kind of invalid
  one, cospec makes as many `git remote get-url origin` calls as the binary's
  twin. `resolveRoot` takes one `probe` option (`false`, or a function asked
  just before the probe) for it: shell completion (`__complete`, which printed
  nothing and stalled behind a wedged `git` on every Tab press) never probes,
  and `new <type> <invalid-slug>` does not probe for a name the binary refuses
  before it selects a root. A contract test walks the whole table behind a
  logging `git` (design D12 holds it). `new <type> <invalid-slug>` and `show`
  with no item keep their refusals' order, which the binary's differs from; D12
  lists both outputs.
- **JSON failure documents stay additive.** Under `--json` the suggestion is the
  one `status` diagnostic, with the binary's code, message, target and fix. The
  command's empty payload stays ahead of it (`list`, `context`, `schemas`). No
  key is added, removed or renamed. `cospec doctor --json` carries the
  suggestion diagnostic in `status`, as it carries the generic one today. The
  text report prints that diagnostic's message and `Fix:` line beneath its
  `initialized` ERROR, as `openspec doctor` prints it. For this failure the
  diagnostic is the one cospec's own root selection built (the binary's report
  is that diagnostic alone, with `root`, `store` and `references` empty), so the
  wrapped `openspec doctor` is not run: the wrapped call would probe `origin`
  again under Bun, whose PATH search differs from the binary's own. Doctor
  therefore probes `origin` once (one call, one warning). A degraded probe's
  warning is printed on stderr and is also one `openspec-stderr` WARNING in
  `findings`, as the binary's stderr is folded for every other failure.
- **Docs and agent guidance.** `apps/docs/concepts/stores.md` (the page that
  owns root resolution and its error codes) and `docs/stores.md` describe the
  suggestion and the rule that it never selects. `.agents/shared.md` gains one
  short rule: a git probe of a directory other than the repository cospec runs
  in removes the hook's repository-location variables (which spawns inherit the
  environment, and the unit test that compares the port with the pinned dist,
  are named there). `CLAUDE.md` and `AGENTS.md` are synced from it. The
  `core/root.ts` header stops calling the suggestion unported.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `store-awareness`: the no-root error suggests the registered store that
  matches the repository's `origin` name. The suggestion never selects that
  store. The git probe ignores the hook's repository-location variables and
  never fails the command. The existing scenarios that name every registered id
  now apply only when no `origin` matches, and the resolver-failure rule now
  says a fix never names bare `openspec` (the suggestion's fix names no
  command).
- `openspec-relationship-health`: doctor's no-root scenario says the carried
  diagnostic names `cospec init` where the binary's names `openspec init`. With
  a matching `origin`, the binary's diagnostic is the suggestion, which names no
  init command. The text report shows that diagnostic beneath the `initialized`
  ERROR, and `doctor` probes `origin` once, through the binary.

## Impact

- New `apps/cli/src/core/git-origin.ts`: the repository-location variable list,
  `envWithoutGitRepoLocation`, `repoNameFromGitUrl`, `toKebabCase`, the bounded
  `gitOriginUrl` probe and `suggestStoreFromGitRemote`. It is a port of
  upstream's `core/store/git.js`, `core/id.js` and `core/root-selection.js` at
  1.17.0. It spawns git through `node:child_process`, never `Bun.spawn` and
  never the wrapped binary's readdir-preload path.
- `apps/cli/src/core/root.ts`: `selectRoot`'s registered-stores branch asks for
  the suggestion before it throws (never in `quiet` mode). The header comment is
  updated to match. `apps/cli/src/commands/doctor.ts` carries that diagnostic as
  the relationship report for this failure, without the wrapped call, and prints
  it in its text report.
- Tests: a new `apps/cli/test/unit/core/git-origin.test.ts`, new rows in
  `apps/cli/test/unit/core/root.test.ts`,
  `apps/cli/test/contract/root-resolution.test.ts` and
  `apps/cli/test/contract/relayed-remedies.test.ts`, and a doctor row in the
  contract suite.
- Docs: `apps/docs/concepts/stores.md`, `docs/stores.md`, `.agents/shared.md`
  and the synced `CLAUDE.md`/`AGENTS.md`.
- Behaviour users can see: in a repository whose `origin` name matches a
  registered store, a command that finds no root names that store and says how
  to select it. It still exits 1 with `no_root_with_registered_stores`. Nothing
  else changes, and no `--json` key changes.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [x] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
