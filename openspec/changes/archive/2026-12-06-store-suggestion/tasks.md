# Tasks

## 1. Failing differential rows first

- [x] 1.1 Add the store-suggestion rows to
      `apps/cli/test/contract/root-resolution.test.ts`: the matching origin
      (human and `list --json`), the five normalization origins, no matching
      store, `defaultStore` against two orgs' `api`, a local root, the `GIT_DIR`
      / `GIT_WORK_TREE` + `GIT_INDEX_FILE` rows set on both runs, no origin,
      outside any repository, no `git` on `PATH`, and the `list`, `context` and
      `schemas` `--json` documents; verify that each oracle row passes against
      the pinned binary, that the cospec rows the port changes fail before the
      port, and that the fall-through rows already pass
- [x] 1.2 Add the store-suggestion variant of the
      `with a store registered, the resolver gives the no-root answer` group to
      `apps/cli/test/contract/relayed-remedies.test.ts` (`context`, `show x`,
      `instructions proposal --change x`, human and `--json`) and a
      `cospec doctor --json` row beside `openspec doctor --json` in the same
      matching repository; verify that the relayed-remedies rows fail before the
      port and that the doctor row passes already (doctor carries the binary's
      diagnostic)

## 2. Port the origin helpers

- [x] 2.1 Create `apps/cli/src/core/git-origin.ts` with
      `GIT_REPO_LOCATION_ENV_VARS`, `envWithoutGitRepoLocation`,
      `repoNameFromGitUrl` and `toKebabCase`, ported from the 1.17.0 dist's
      `core/store/git.js` and `core/id.js` (design D1); verify with new
      `apps/cli/test/unit/core/git-origin.test.ts` rows holding upstream's
      `git-repo-name.test.ts` tables and an env carrying all six variables
- [x] 2.2 Add `gitOriginUrl(dir, bounds = GIT_EXEC_OPTIONS)` (async
      `node:child_process` `execFile`, upstream's 15 s / `SIGKILL` / 16 MiB
      bounds, the cleaned env, trimmed output, `null` on every failure) and the
      `OpenSpecGitProbeWarning` on a resource failure (design D2-D4); verify in
      `apps/cli/test/unit/core/git-origin.test.ts` with fake `git` shims that
      sleep past a 200 ms timeout and overflow a small `maxBuffer` (POSIX only),
      a missing `git`, a repository with no origin, and the default bounds
- [x] 2.3 Add `suggestStoreFromGitRemote(dir, registeredIds)` (origin, then
      repository name, then kebab id, then a kebab-id check against `root.ts`'s
      `KEBAB_ID`, then membership); verify with
      `apps/cli/test/unit/core/git-origin.test.ts` rows over temporary
      repositories: a match, a normalized match, no match, and no origin

- [x] 2.4 Make `gitOriginUrl` answer `null` for a git ended by a signal, as
      upstream's `gitProbe` does for every failure, and find `git` the way
      `execvp` does on a POSIX host, on both runtimes: each PATH entry's `git`
      in order (an empty or `.` entry is `./git`, an unset PATH is
      `/usr/bin:/bin`), moving past `ENOENT`, `ENOTDIR` and `EACCES` and
      stopping at any other failure (design D2, D7); verify in
      `apps/cli/test/unit/core/git-origin.test.ts` with self-signalling fake
      gits, shims with a missing (`ENOENT`) and a non-executable (`EACCES`)
      interpreter ahead of the real git, a directory named `git` and a file as a
      PATH entry, a non-executable `git` and a symlink loop that end the search,
      the empty, `.` and relative entries, and an unset PATH, and with the
      contract rows in `apps/cli/test/contract/root-resolution.test.ts` beside
      the pinned binary run under Node
      (`bun test test/unit/core/git-origin.test.ts`: 59 pass, 0 fail;
      `bun test test/contract/root-resolution.test.ts -t "killed by SIG"`: 2
      pass, `-t "cannot start does not hide"`: 1 pass,
      `-t "EACCES|ENOEXEC|ELOOP|entry"`: 5 pass; the EACCES, ELOOP, `.` and
      empty-entry rows failed before the change)

- [x] 2.5 Read every relative, empty and `.` PATH entry of the `git` search
      against the directory being probed (the binary runs there; `--cwd` must
      never run the invocation directory's `git`), skip an entry at least
      `PATH_MAX` long as libuv does, and make every spawn failure of the probe
      mean "no suggestion" as upstream's `gitProbe` does, with a comment that
      the binary is the oracle so the mapping is not a swallowed error (design
      D2, D7); verify in `apps/cli/test/unit/core/git-origin.test.ts` with the
      entries `""`, `.`, `bin`, `./bin` and `../sibling/bin` probing a directory
      other than the working directory (a marker file proves which `git` ran), a
      component over `NAME_MAX` and an entry over `PATH_MAX`, and with the
      contract rows in `apps/cli/test/contract/root-resolution.test.ts` (`--cwd`
      from another directory holding a planted `git`, and the two length rows)
      beside the pinned binary run under Node

- [x] 2.6 Start the probe's `git` in the probed directory (`cwd`) with `PWD`
      naming it (kept when it already names that directory), so a wrapper that
      re-executes `git` and a `#!/usr/bin/env` shebang search PATH from there,
      and enumerate every input of the spawn against the binary's child in a
      table (design D9); verify in `apps/cli/test/unit/core/git-origin.test.ts`
      ("the probe's git sees what the dist's git sees from the probed
      directory": the recorded argv, cwd, `PWD`, `OLDPWD`, every variable, stdin
      and the SIGKILL answer equal the dist probe run by Node from the probed
      directory) and with the contract rows in
      `apps/cli/test/contract/root-resolution.test.ts` (`--cwd` with a
      `#!/usr/bin/env` shebang and with a re-executing wrapper, each with a `.`
      and an empty PATH entry and a file planted in the invocation directory
      whose marker never appears, and the row that compares the child's cwd and
      `PWD` with the binary's)

- [x] 2.7 Give the probe's child the invoking shell's environment and the `PWD`
      a shell's `cd` would give the binary: no `.env` from the invocation
      directory (the runtime flags of change `no-cwd-autoload`, which every
      spawn this change adds already passes: the probe spawns through
      `node:child_process` and the tests through `entryArgv`, held by
      `test/unit/compile-autoload-flags.test.ts`), the inherited `PWD` untouched
      with no `--cwd`, and the `--cwd` path as given, made absolute lexically
      (`cdTarget` in `core/root.ts`, `ProbeShell.pwd`, `GlobalFlags.cwdGiven`),
      adding the environment-source row to design D9's table; verify with the
      `.env` rows and the `PWD and the working directory` rows in
      `apps/cli/test/contract/root-resolution.test.ts` (each beside the pinned
      binary under Node), the `cdTarget` rows in
      `apps/cli/test/unit/core/root.test.ts` and the `--cwd <link>` and
      `no --cwd` rows in `apps/cli/test/unit/core/git-origin.test.ts`

## 3. Wire the suggestion into root selection

- [x] 3.1 In `apps/cli/src/core/root.ts` `selectRoot`, call
      `suggestStoreFromGitRemote(cwd, ids)` inside the registered-stores branch
      unless `quiet`, and throw upstream's suggestion message and fix (target
      `openspec.root`, code `no_root_with_registered_stores`) when it returns an
      id, the generic error otherwise; verify with
      `apps/cli/test/unit/core/root.test.ts` (the existing generic row
      unchanged, a new suggestion row, and recording-fake-git rows showing no
      call with no store registered, with a qualifying root, and in `quiet`
      mode) and with the rows from 1.1 and 1.2, now all passing
- [x] 3.2 Update `core/root.ts`'s header (the selection order's step 4 and the
      sentence calling the suggestion owned by `store-suggestion`) to describe
      the ported suggestion; verify by reading the header against the code
- [x] 3.3 Run `cospec templates` and `cospec schema which` beside the pinned
      binary in a rootless repository whose origin matches a registered store,
      with a recording fake `git` on `PATH`, as a row in
      `apps/cli/test/contract/root-resolution.test.ts`; verify the output equals
      the binary's and cospec makes no git call

- [x] 3.4 Show the no-root diagnostic (message and `Fix:`) beneath the
      `initialized` ERROR in `doctor`'s text report, leaving `findings` and
      `--json` unchanged, and have `doctor` carry its own selection's
      `no_root_with_registered_stores` diagnostic as the relationship report
      (`root`, `store` and `references` empty) without running the wrapped
      `openspec doctor`, so `origin` is probed once and by cospec's search
      (design D8); verify with
      `apps/cli/test/contract/relayed-remedies.test.ts -t "doctor     .text."`
      (2 pass, 0 fail), `-t "doctor probes the origin once"` (2 pass, 0 fail)
      and `-t "cannot start"` (4 pass, 0 fail: `--json` and text, a missing and
      a non-executable interpreter, each failing before the change)

- [x] 3.5 Run the scratch parse-refusal spawn (`binaryParseRefusal`) with an
      empty store registry (a private `XDG_DATA_HOME`, through a new `env` on
      the wrapped-spawn shape) so a forward command probes `origin` once; verify
      with the logging-git row in
      `apps/cli/test/contract/relayed-remedies.test.ts` over `schemas`,
      `schemas --json`, `context` and `show x`
- [x] 3.6 Fold a degraded probe's `OpenSpecGitProbeWarning` into `doctor`'s
      findings as one `openspec-stderr` WARNING in the no-root-with-stores case
      (a `warning` listener around the selection), keep it on stderr once, and
      document it on `apps/docs/reference/commands.md`'s `cospec doctor` row;
      verify with the overflow rows (`--json` and text) in
      `apps/cli/test/contract/relayed-remedies.test.ts`
- [x] 3.7 Decide a forward row's parse refusal before the probe: `resolveRoot`
      takes a `probe` option (a function here; D12 adds `false`) that
      `callPassthrough` answers by asking `binaryParseRefusal` once, so an argv
      the binary refuses makes no `git` call and never waits for a wedged one,
      and an argv that parses still probes exactly once (design D5); verify with
      the two rows in `apps/cli/test/contract/relayed-remedies.test.ts` (the
      `-t` pattern `decided before the probe`: zero `get-url` calls and the
      binary's stderr for `schemas --bogus`, `schemas --json --bogus` and
      `show x y`; the pattern `wedged git, and prints no`) and the existing
      one-call forward rows

- [x] 3.8 Print a degraded probe's `OpenSpecGitProbeWarning` only where the
      binary's reaches stderr: `gitOriginUrl` takes `emitWarning`, and
      `resolveRoot` turns it on for `--json` and for `probeWarning: 'text'`,
      which `context` and `doctor` pass (design D3, corrected: D3 and D5 had
      said cospec's stderr matched the binary's line for line); verify with the
      `degraded-probe warning, command by command` rows in
      `apps/cli/test/contract/relayed-remedies.test.ts` (text and `--json` of
      `list`, `view`, `show`, `status`, `instructions`, `schemas`, `validate`,
      `archive`, `context` and `doctor` behind a `git` that overflows the
      buffer, and `list` behind a wedged one, each against the binary under
      Node) and the `emitWarning: false` rows in
      `apps/cli/test/unit/core/git-origin.test.ts`

## 4. Docs and agent guidance

- [x] 4.1 Update `apps/docs/concepts/stores.md` (precedence step 5 and the
      `no_root_with_registered_stores` table row) with the origin-name
      suggestion, its message, and the rule that it suggests and never selects,
      and update `docs/stores.md`'s step 5 to match; verify with
      `mise run docs:build` and a read of both pages (`mise run docs:build`:
      exit 0, "build complete in 1.68s.")
- [x] 4.2 Add one sentence to `.agents/shared.md`: cospec's own git probe of a
      target directory removes `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`,
      `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES` and
      `GIT_COMMON_DIR` (`core/git-origin.ts`), since cospec runs inside hk
      hooks; then run `mise run agents:sync`; verify with
      `mise run agents:check`
- [x] 4.3 Document on the pages that own the facts:
      `apps/docs/reference/commands.md`'s `cospec doctor` row (the text report
      prints the no-root diagnostic under the `initialized` ERROR; with stores
      registered cospec builds it itself and does not run OpenSpec's doctor for
      that failure) and `docs/stores.md`'s step 5 (the `execvp` search rules and
      doctor's single probe); verify with `mise run docs:build` and a read of
      both

- [x] 4.4 Document the probe's environment and `PWD` rule and the commands on
      which the degraded-probe warning reaches stderr on
      `apps/docs/concepts/stores.md` (step 5 and the Errors section),
      `docs/stores.md` and `.agents/shared.md`, then `mise run agents:sync`;
      verify with `mise run docs:build` and `mise run agents:check`

## 5. End-to-end checks

- [x] 5.1 In a temp directory with HOME and the XDG dirs pointed at a temp dir,
      run the source CLI through verification rows 1.7, 2.3, 3.4 and 7.6 (the
      suggestion in a fresh repository, its two remedies selecting the store,
      and a run from another repository's `pre-commit` hook); verify each row's
      observed output and record it in `verification.md`. The archive commit
      follows this one

## 6. Spawn git only where the binary does

- [x] 6.1 Build the probe matrix: every command path of
      `apps/cli/src/core/command-table.ts` (hidden rows and aliases included) in
      a valid argv and in each kind of invalid argv that applies, with the
      binary's twin argv and, for a cell with no twin, the count cospec owes and
      why, in `apps/cli/test/contract/support/probe-matrix.ts`; record the
      binary's count per cell by running it behind a logging `git`, and put the
      table in design D12; verify with the first rows of
      `apps/cli/test/contract/store-suggestion-probe.test.ts`, which fail on the
      two reported cases
- [x] 6.2 Add one `probe` option to `resolveRoot` (`false`, or a function asked
      just before the probe, replacing `beforeProbe`), load `core/git-origin.ts`
      only at the line that probes, move the kebab grammar to
      `core/kebab-id.ts`, pass `probe: false` from every root read of
      `__complete`, and have `new` pass whether the slug its argv names is
      valid, leaving its refusals in their order; verify with the `probe:` rows
      in `apps/cli/test/unit/core/root.test.ts` and the whole matrix in
      `apps/cli/test/contract/store-suggestion-probe.test.ts`
- [x] 6.3 Make `apps/cli/test/unit/commands/complete-lazy.test.ts` assert that
      neither `src/index.ts` nor `src/commands/complete.ts` imports
      `src/core/git-origin.ts`; verify by running it, and by adding a static
      import of the probe to `root.ts` and watching the row fail
- [x] 6.4 Document the rule on `docs/stores.md` and
      `apps/docs/concepts/stores.md`, name the `probe` option and the matrix in
      `.agents/shared.md`, then `mise run agents:sync`; verify with
      `mise run docs:build` and `mise run agents:check`
