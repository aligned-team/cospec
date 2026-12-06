# Design

## Context

cospec resolves the operating root natively in `apps/cli/src/core/root.ts`. That
code is a port of upstream's `resolveOpenSpecRoot`, and it throws before any
wrapped spawn. Its registered-stores branch (`selectRoot`) builds the generic
`no_root_with_registered_stores` error from the sorted ids. Upstream 1.17.0 adds
`suggestStoreFromGitRemote` in front of that throw
(`dist/core/root-selection.js`). It uses `gitOriginUrl`, `repoNameFromGitUrl`
and `envWithoutGitRepoLocation` (`dist/core/store/git.js`) and `toKebabCase`
(`dist/core/id.js`). cospec has no git helper today. Its only git spawns are
doctor's hook probe (`core/git-hooks.ts`, `node:child_process`) and
`check-commit`'s staged-file list. Both inherit the process environment and
neither removes the repository-location variables. `check-commit` must not
remove them, because it reads the hook's own index; what doctor's hook probe
should do is the round plan's business, not this change's. The test preload
removes those variables for every test, so only a row that sets them itself can
show a missing strip.

The proposal covers what changes and the specs cover the behaviour. This
document records how the port is built.

## Goals / Non-Goals

**Goals:**

- A line-for-line port of the four upstream helpers. The tests check its answers
  against the pinned binary, not against a hand-written copy.
- A probe that cannot hang a command, cannot read the wrong repository, and
  cannot turn a probe failure into a command failure.

**Non-Goals:**

- Other git facts upstream's `git.js` probes (`gitHasCommits`, status, remote
  listing). cospec's `store doctor` relays the binary for those.
- Changing `core/git-hooks.ts` or `check-commit`. Their git environment is not
  part of this change.
- Respelling or classifying the new sentences in `remedies.ts` or
  `remedy-sources.ts`. They name no bare `openspec` command, and the remedy
  enumeration's pattern (a space after `openspec`) does not match
  `openspec/config.yaml`.

## Decisions

### D1. One new module, `core/git-origin.ts`, called from one place

The module exports `GIT_REPO_LOCATION_ENV_VARS`, `envWithoutGitRepoLocation`,
`repoNameFromGitUrl`, `toKebabCase`, `gitOriginUrl` and
`suggestStoreFromGitRemote(dir, registeredIds)`. `selectRoot` calls the last one
inside its `ids.length > 0` branch, before it throws. The registered ids it
passes are the ones the generic message lists. A suggestion produces the
suggestion diagnostic. Otherwise the existing generic diagnostic is thrown
unchanged. `isKebabId` reuses `root.ts`'s existing `KEBAB_ID` pattern rather
than declaring a second copy.

Rejected: inlining the helpers in `root.ts`. That file is already the resolver's
largest module. A separate module also lets the URL and kebab tables be
unit-tested without a sandbox.

### D2. `node:child_process` `execFile`, async, with upstream's bounds

`gitOriginUrl` runs
`execFile('git', ['-C', dir, 'remote', 'get-url', 'origin'])` with
`encoding: 'utf8'`, `timeout: 15_000`, `killSignal: 'SIGKILL'` and
`maxBuffer: 16 * 1024 * 1024`. Its `env` is
`envWithoutGitRepoLocation(process.env)`. It trims the output, and empty output
means no origin. Every failure of the started child returns `null`, as
upstream's `gitProbe` returns `null` for every failure. That covers `ENOENT` for
a missing git, a non-zero exit for a directory outside a repository or with no
origin, a child ended by a signal (`code: null` and a signal name: a crash, an
OOM kill), a timeout and an overflow, and every spawn failure whatever its errno
(`ENAMETOOLONG` from an over-long `PATH` component, say): upstream's `gitProbe`
catches every error. The binary is the oracle for this probe, so the mapping is
not a swallowed error, and it is limited to the probe's spawn (one `try` around
`execGit`); nothing else in cospec maps an unexpected error to a value.
`selectRoot` is already async, so nothing synchronous blocks the event loop.

Rejected: `Bun.spawn`, which cospec must never depend on (the CLI also runs
under Node, as `core/git-hooks.ts` notes). Rejected: the readdir-preload spawn
path, which is for the wrapped binary only, and git is not that binary.
Rejected: `spawnSync`, which would block for up to 15 s on a wedged mount, with
no gain.

### D3. The resource-failure warning is upstream's `process.emitWarning`, printed where the binary's reaches stderr

A timed-out or overflowing probe calls
`process.emitWarning('git remote get-url origin did not complete in <dir>; store Git facts are unavailable for this run.', 'OpenSpecGitProbeWarning')`,
upstream's exact call. It is detected the way `isProbeResourceFailure` detects
it: `ERR_CHILD_PROCESS_STDIO_MAXBUFFER`, `ETIMEDOUT`, or `killed` with
`SIGKILL`. A missing git, a directory outside a repository and a missing origin
stay silent.

Whether the line reaches the user is not the same for every command, because
`emitWarning` delivers on a later tick and the binary's failure paths end
differently (read from the 1.17.0 dist and run, behind a `git` whose output
overflows the buffer, and, for `list`, behind one that never answers):

- With `--json`, `resolveRootForCommand` catches the root-selection error,
  prints the failure document, sets `process.exitCode` and returns. The process
  ends on its own, so the warning prints. This holds for every command.
- In text mode the error propagates to the command's action. `list`, `view`,
  `show`, `status`, `instructions`, `schemas`, `validate`, `archive` and
  `new change` handle it with `process.exit(1)` in the same run of microtasks,
  before the tick, so the binary prints no warning. `context` and `doctor` catch
  the error, print it and set the exit code without exiting, so they do print
  it.

cospec prints the warning for exactly those commands and cases and for no
others: `gitOriginUrl` takes `emitWarning` (default on), and `resolveRoot` turns
it on when the run is `--json` or when the caller passes `probeWarning: 'text'`,
which only `context` and `doctor` do. cospec's own commands with no binary
counterpart (`apply`, `migrate`, `sync-blockers`, `sync-specs`, `complete`)
follow the common rule: a warning in `--json`, none in text. The text is the
binary's line either way; under Node cospec's stderr matches the binary's line
for line, and under Bun the runtime's own prefix differs. An earlier revision
emitted it on every failing command, which printed a stderr line the binary does
not print for `list` and its siblings in text mode.

Rejected: a hand-written `Warning: …` line, which would differ from the binary
under Node for no reason. Rejected: always emitting it, which differs from the
binary on nine commands in text mode.

### D4. Tests inject the bounds, production never does

`gitOriginUrl(dir, bounds = GIT_EXEC_OPTIONS)` takes an optional bounds object.
A unit test can then hit the timeout with a fake `git` that sleeps under a short
timeout, and the overflow with a fake `git` that prints more than a small
`maxBuffer`. `selectRoot` always passes nothing. A unit row asserts that the
exported defaults equal upstream's numbers. Fake-git rows are POSIX shell shims,
skipped on Windows as upstream skips its own.

### D5. The probe starts at the invocation directory, and `templates`/`schema` never probe

The probe starts at `ctx.cwd`, which is `--cwd` or the process directory. The
resolver has already checked that it is an existing directory
(`directory_not_found`), so upstream's file-entry fallback in
`canonicalDirectory` has no cospec counterpart. The resolver's existing `quiet`
mode serves `templates` and `schema`, for which the binary selects no root. In
that mode the probe is skipped and the generic error is thrown as today. That
error is never printed: those commands rerun the binary in the invocation
directory. So they spawn no extra git and emit no probe warning of their own;
the binary's rerun is the only one that can print one. On every other command
the warning follows D3, never more often than the binary prints it.

The forward rows ask the binary for an argv parse refusal in a scratch directory
first (`binaryParseRefusal`). That run would select a root and probe `origin`
itself, a second time. The binary parses before it selects, so a registry cannot
change a refusal; the scratch run therefore runs with a private, empty
`XDG_DATA_HOME` (a new `env` on the spawn shape) and never reaches the probe, so
a forward command costs one probe, as the binary costs one.

The refusal is also decided before cospec's own probe, not after it: the binary
parses its argv before it selects a root, so behind a wedged `git`
`openspec schemas --bogus` refuses at once while a refusal asked for after the
probe would wait the probe's 15 s and print its warning. `resolveRoot` takes an
optional `probe` (D12), which may be a function called once just before the
probe of a no-root failure (never when no probe would be made) and answering
whether to probe. A forward row passes one that asks `binaryParseRefusal`; a
refusal skips the probe, and `callPassthrough` returns that same refusal (it is
asked once, whichever failure asks first). An argv that parses probes once, as
before: `schemas --bogus` makes no `git` call and `schemas` makes exactly one.

### D6. Differential rows set the repository-location variables themselves

The test preload removes `GIT_DIR` and its siblings, so a row that omits them
cannot catch a missing strip. The hook-variable rows set the variables on both
the cospec run and the oracle run, each pointing at a second repository whose
`origin` names a different registered store. Only `GIT_DIR` and `GIT_COMMON_DIR`
change what `git remote get-url origin` reads, so only the rows that set one of
them can fail on a leak (S10, S10b, S12); the rows for the other four variables
(S11) agree with the binary either way. The proof that all six are removed is
the unit rows: the dist's list equals cospec's, and a recording `git` sees none
of them.

### D7. `git` is found the way `execvp` finds it, on every runtime

Node starts a child through `execvp` (libuv's search): each PATH entry's `git`
in order, moving past `ENOENT`, `ENOTDIR` and `EACCES` and stopping at any other
failure (`ENOEXEC`, `ELOOP`). An empty entry is the current directory's `git`,
as is `.`, and a relative entry is relative to the current directory of the
process that runs it: the binary runs in the directory it probes, so for the
port every non-absolute entry is read against that directory (`--cwd` runs as if
invoked from the target), never cospec's own cwd. libuv skips an entry at least
`min(PATH length + 1, PATH_MAX)` long. A PATH that is unset means
`/usr/bin:/bin`. Bun's search differs both ways: it stops at a shim whose
interpreter is missing or not executable (reading as "no git" while the binary,
run by Node, finds the real one and names the store), and it walks past a
symlink loop the binary stops at. On POSIX, `execGit` therefore makes the search
itself on both runtimes, one `execFile` per entry with an explicit path
(`<probed directory>/./git` for an empty or `.` entry and
`<probed directory>/<entry>/git` for a relative one, concatenated so the kernel
reads `..` and links from there; the bare name never searches PATH again), and
stops where libuv stops. A search that ends in any failure, or runs out of
entries, means no suggestion, and so does any spawn failure outside the search's
`ENOENT`/`ENOTDIR`/`EACCES` (D2). Windows resolves through `PATHEXT` and is left
to the runtime.

The child is also started in the probed directory (`cwd`), with the `PWD` a
shell would have set (D9), because what the started git does next searches PATH
too: a version manager's wrapper that re-executes `git`, and a
`#!/usr/bin/env <interpreter>` shebang, both resolve a relative or empty entry
against their own working directory. With `--cwd <target>` the process directory
is elsewhere, so a child that inherited it would run a file planted there that
neither the binary run from the target nor main runs. D9 lists every input of
the spawn against the binary's.

Rejected: starting the walk only after Bun reports `ENOENT`. Bun reports
`EACCES` for the same kind of shim, and a symlink loop or a non-executable file
never reaches the walk, so the two runtimes would still disagree.

### D8. `doctor` carries its own selection's no-root diagnostic

`doctor` selects its root through `resolveRoot` like every command. When that
fails with `no_root_with_registered_stores`, the one failure whose text depends
on the `origin` probe, `checkOpenspecRelationship` takes the diagnostic as
`known` and reports `root: null`, `store: null`, `references: []` and
`status: [<diagnostic>]` without running the wrapped `openspec doctor`. That is
exactly the binary's report for this failure (checked against 1.17.0), and the
diagnostic already equals the binary's, in cospec's spelling, by the matrix
rows. Running the wrapped call as well would probe `origin` a second time, and
under Bun, where the search differs from the binary's own, so a shim ahead of
the real git would hide the suggestion from `doctor` alone. Every other failure,
and every selected root, still delegates. The text report prints the
diagnostic's message and `Fix:` line beneath the `initialized` ERROR, as
`openspec doctor` prints it; `findings` and `--json` carry no second diagnostic
entry. The one extra entry is a degraded probe's warning: cospec collects the
`OpenSpecGitProbeWarning` its own selection emitted (a `process` `warning`
listener around the selection) and adds it as one `openspec-stderr` WARNING,
which is what the wrapped doctor's stderr folding did for the binary's own copy
of the line, so nothing the old report carried is lost; Node still prints it on
stderr once.

### D9. Every input of the probe's spawn equals the binary's, run from the probed directory

The reference is the pinned binary's own child, read from
`dist/core/store/git.js` at 1.17.0
(`execFileAsync('git', ['-C', dir, ...], { ...GIT_EXEC_OPTIONS, env })` inside
`gitProbe`) and run: a Node child started in the probed directory with the `PWD`
a shell's `cd <dir> && openspec` gives it, with a recording `git` that logs what
it was given. cospec's child is the in-process
`gitOriginUrl(dir, bounds, { pwd })` with the process directory elsewhere, as
`--cwd` leaves it, or in `dir` itself with no `pwd`, as a run with no `--cwd`
is. The rule is the shell's: with no `--cwd` nothing changed directory, so the
child gets the process's `PWD` as it is; `--cwd <path>` is `cd <path>`.
`test/unit/core/git-origin.test.ts` ("the probe's git sees what the dist's git
sees from the probed directory") compares the two records and fails on any
difference.

| Input                                                                                                                                                                                                                                               | The binary's child                                                                                                                                                                                                 | cospec's child                                                                                                                                                                                                                                                                                                                                                                                  | Equal                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Executable                                                                                                                                                                                                                                          | `git`, found by libuv's `execvp` search over the child's `PATH`, relative entries against the child's cwd (the probed directory)                                                                                   | the same search made in `execGit` (D7), one explicit path per entry, relative entries concatenated onto the probed directory; Windows keeps the runtime's lookup                                                                                                                                                                                                                                | yes: same file for every entry kind (absolute, relative, empty, `.`, over-long, unreadable)                                                                                                                                                                                                                                                             |
| argv                                                                                                                                                                                                                                                | `git -C <dir> remote get-url origin`; `argv[0]` is the bare `git`                                                                                                                                                  | `<entry>/git -C <dir> remote get-url origin`; `argv[0]` is the path the search chose                                                                                                                                                                                                                                                                                                            | args yes; `argv[0]` accepted: a script gets its own path in both (the record's `argv0` line), and git reads it only to find its own install, which is the same file the search chose                                                                                                                                                                    |
| cwd                                                                                                                                                                                                                                                 | the process's own directory, which the shell put it in (no `cwd` option)                                                                                                                                           | the probed directory (`cwd: resolve(dir)`): the process's own directory with no `--cwd`, the `--cwd` directory otherwise                                                                                                                                                                                                                                                                        | yes                                                                                                                                                                                                                                                                                                                                                     |
| `PATH`                                                                                                                                                                                                                                              | the process's, passed as is                                                                                                                                                                                        | the process's, passed as is                                                                                                                                                                                                                                                                                                                                                                     | yes                                                                                                                                                                                                                                                                                                                                                     |
| `PWD`                                                                                                                                                                                                                                               | what the shell set: with no `cd`, the one it inherited, untouched; after `cd <path>`, `<path>` as given, made absolute lexically (a link is not resolved) and, if relative, read against the shell's logical `PWD` | with no `--cwd`: the process's own, untouched (set, stale or unset). With `--cwd <path>`, or a directory other than the process's (`doctor`'s chosen installation): `<path>` made absolute lexically, a relative one read against the inherited `PWD` when that names the process's directory and the result names the same directory as the process-relative path (`cdTarget`, `core/root.ts`) | yes. Rows: `cd <link> && cospec list`, `cospec --cwd <link> list` (also with a trailing slash, a `..` and a relative path inside the link) and `--cwd <real path>` from inside the link suggest what `cd <path> && openspec list` does behind an `includeIf "gitdir:<link>/"` rule; a recording git sees the same `cwd` and `PWD` lines in both         |
| `OLDPWD`                                                                                                                                                                                                                                            | the shell's, set by its `cd`                                                                                                                                                                                       | inherited unchanged                                                                                                                                                                                                                                                                                                                                                                             | accepted: the directory a shell's `cd` came from is unknowable here; it names no file the child runs and no repository                                                                                                                                                                                                                                  |
| Environment source                                                                                                                                                                                                                                  | the invoking shell's alone: Node loads no `.env` from the working directory                                                                                                                                        | the invoking shell's alone: no runtime cospec starts loads a `.env`, `bunfig.toml` or `.npmrc` from the working directory (`--no-env-file`, `--config=<empty bunfig>` and `--no-install` on every source run and every wrapped Bun, `--no-compile-autoload-*` on every compiled binary; change `no-cwd-autoload`, held by `test/unit/compile-autoload-flags.test.ts`)                           | yes. Row: a `.env` in the invocation directory that rewrites the origin url through `GIT_CONFIG_COUNT`/`KEY_0`/`VALUE_0` and sets a marker changes neither the suggestion nor what the probe's git sees, with `cospec list` from the target and `cospec --cwd <target> list` from the directory holding the `.env`, compared with the binary under Node |
| `HOME`, `XDG_*`, `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`, `GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_COUNT`/`KEY_n`/`VALUE_n`, `GIT_CONFIG_PARAMETERS`, `GIT_CEILING_DIRECTORIES`, `GIT_NAMESPACE`, `GIT_PREFIX`, `GIT_EXEC_PATH` and every other variable | the process's, as is                                                                                                                                                                                               | the process's, as is                                                                                                                                                                                                                                                                                                                                                                            | yes (a sentinel for each is in the compared record)                                                                                                                                                                                                                                                                                                     |
| `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_COMMON_DIR`                                                                                                                          | removed (`envWithoutGitRepoLocation`)                                                                                                                                                                              | removed by the same list                                                                                                                                                                                                                                                                                                                                                                        | yes                                                                                                                                                                                                                                                                                                                                                     |
| `__CF_USER_TEXT_ENCODING`                                                                                                                                                                                                                           | whatever macOS gave the Node process                                                                                                                                                                               | whatever macOS gave the runtime                                                                                                                                                                                                                                                                                                                                                                 | accepted: set by the OS or the runtime at start-up, not by any spawn input; not compared                                                                                                                                                                                                                                                                |
| stdio                                                                                                                                                                                                                                               | `execFile` default: three pipes, stdin open                                                                                                                                                                        | the same call                                                                                                                                                                                                                                                                                                                                                                                   | yes (the record's `stdin` line)                                                                                                                                                                                                                                                                                                                         |
| timeout, kill signal, output bound, encoding                                                                                                                                                                                                        | 15 000 ms, `SIGKILL`, 16 MiB, `utf8`                                                                                                                                                                               | the same constants (`GIT_EXEC_OPTIONS`)                                                                                                                                                                                                                                                                                                                                                         | yes (the bounds row compares the objects; the SIGKILL row shows a `TERM` trap never runs)                                                                                                                                                                                                                                                               |
| other spawn options (`shell`, `detached`, uid/gid, `windowsHide`, abort signal)                                                                                                                                                                     | defaults                                                                                                                                                                                                           | defaults                                                                                                                                                                                                                                                                                                                                                                                        | yes                                                                                                                                                                                                                                                                                                                                                     |
| Runtime that spawns                                                                                                                                                                                                                                 | Node                                                                                                                                                                                                               | Node or Bun                                                                                                                                                                                                                                                                                                                                                                                     | accepted: why the search is made explicitly (D7)                                                                                                                                                                                                                                                                                                        |

Rejected: a shell-style `cd` emulation that also sets `OLDPWD` (it would invent
a previous directory), and passing `argv0` (Node's `execFile` does not forward
it, and `spawn` would mean reimplementing its timeout and output handling for no
observable gain).

### D12. The probe runs where the binary spawns git, and nowhere else

The probe only names a store in the no-root failure's message, so it has no
reason to run where that message is not printed, and every reason not to run
where the binary does not run it: a Tab press that stalled 15 s behind a wedged
`git` (`cospec __complete`), and `cospec new <type> <invalid-slug>`, which
probed for a name the binary refuses before it selects a root. Two patches would
have fixed those two. The class is "cospec spawns git where the binary's twin
does not", so it is closed with one mechanism and one table.

**The mechanism.** `resolveRoot` takes one option, `opts.probe`: `false` never
probes, a function is asked once just before the probe and answers whether to
(the forward rows' `binaryParseRefusal` of D5, which replaces the former
`beforeProbe`), and the default probes. `core/git-origin.ts` is loaded at the
one line that probes (a dynamic `import()` in `selectRoot`), so a command that
never probes never loads it, and `core/kebab-id.ts` holds the id grammar
`root.ts` and the probe share. Two callers pass it:

- `__complete` passes `probe: false` at all three of its root reads
  (`completionRoot`). Every failure there is silent, so the message the probe
  would feed is never printed. `test/unit/commands/complete-lazy.test.ts`
  asserts neither the entry point's nor `complete.ts`'s import graph contains
  the probe module.
- `new` computes the slug its argv names before it selects the root and passes
  `probe: <the binary accepts the slug>`, the pinned `validateChangeName` ported
  as `binaryAcceptsChangeName` (`core/kebab-id.ts`): non-empty, at most 200
  characters, the kebab id grammar (a leading digit is allowed). It is not
  cospec's own change id, which starts with a letter and has no length cap. The
  binary refuses an invalid name first (`new change Bad_Slug` prints
  `Change name must be lowercase` with no `git` run; a 201-character name prints
  `Change name is too long (200 characters max)` with none), and cospec's own
  `new <type> <slug>` refuses it after the root, as it always has. Reordering
  that would change which refusal a user sees, so it is listed under unresolved
  below, not changed: cospec shows the root failure without a suggestion, and
  starts no git.

**The table.** Rows are every command path of `command-table.ts`, hidden rows
and aliases included (`(global flags)` groups `--json`, `--store`,
`--store-path` and the pre-root refusals that are not one command's). Columns
are a valid argv with no root and stores registered, then each kind of invalid
argv that applies. A cell is `B/C`: the number of `git remote get-url origin`
calls the 1.17.0 binary's twin makes, then cospec's, counted by a logging `git`
first on `PATH`; several cells of one kind print each distinct pair. `-` means
the binary has no twin for the argv. `*` marks a divergence kept on purpose. `.`
means the kind does not apply (no required argument, no value to get wrong). The
binary's count is measured, never assumed: the contract test
`store-suggestion-probe.test.ts` makes this table (from
`test/contract/support/probe-matrix.ts`, one cell per argv pair) and fails when
a count differs.

| Command path           | valid    | missing argument | unknown option | bad value | too many |
| ---------------------- | -------- | ---------------- | -------------- | --------- | -------- |
| `(global flags)`       | 1/1 0/0  | .                | .              | 0/0       | 0/0      |
| `init`                 | 0/0      | .                | 0/0            | 0/0       | 0/0      |
| `update`               | 0/0      | .                | 0/0            | .         | 0/0      |
| `doctor`               | 1/1      | .                | 0/0            | .         | 0/0      |
| `new`                  | 1/1      | -/0              | 0/0            | 0/0 -/1   | 0/0      |
| `new change`           | 1/1 1/0* | 0/0              | 0/0            | 0/0       | 0/0      |
| `migrate`              | -/1      | -/0              | -/0            | -/1       | -/0      |
| `validate`             | 1/1      | .                | 0/0            | 1/1       | 0/0      |
| `status`               | 1/1      | .                | 0/0            | 1/1       | 0/0      |
| `list`                 | 1/1      | .                | 0/0            | 1/1       | 0/0      |
| `instructions`         | 1/1      | .                | 0/0            | 1/1       | 0/0      |
| `apply`                | -/1      | -/0              | -/0            | -/1       | -/0      |
| `archive`              | 1/1      | -/0              | 0/0            | 1/1       | 0/0      |
| `sync-specs`           | -/1      | -/0              | -/0            | -/1       | -/0      |
| `sync-blockers`        | -/1      | .                | -/0            | .         | -/0      |
| `store`                | .        | 0/0              | .              | 0/0       | .        |
| `store setup`          | 0/0      | .                | 0/0            | .         | 0/0      |
| `store register`       | 0/0      | .                | 0/0            | .         | 0/0      |
| `store unregister`     | 0/0      | 0/0              | 0/0            | .         | 0/0      |
| `store remove`         | 0/0      | 0/0              | 0/0            | .         | 0/0      |
| `store list`           | 0/0      | .                | 0/0            | .         | 0/0      |
| `store ls`             | 0/0      | .                | 0/0            | .         | 0/0      |
| `store doctor`         | 0/0      | .                | 0/0            | .         | 0/0      |
| `context`              | 1/1      | .                | 0/0            | .         | 0/0      |
| `workset`              | .        | 0/0              | .              | 0/0       | .        |
| `workset create`       | 0/0      | .                | 0/0            | .         | 0/0      |
| `workset list`         | 0/0      | .                | 0/0            | .         | 0/0      |
| `workset ls`           | 0/0      | .                | 0/0            | .         | 0/0      |
| `workset open`         | 0/0      | 0/0              | 0/0            | .         | 0/0      |
| `workset remove`       | 0/0      | 0/0              | 0/0            | .         | 0/0      |
| `show`                 | 1/1      | 1/0*             | 0/0            | 1/1       | 0/0      |
| `view`                 | 1/1      | .                | 0/0            | .         | 0/0      |
| `schemas`              | 1/1      | .                | 0/0            | .         | 0/0      |
| `schema`               | .        | 0/0              | .              | 0/0       | .        |
| `schema which`         | 0/0      | .                | 0/0            | .         | 0/0      |
| `schema validate`      | 0/0      | .                | 0/0            | .         | 0/0      |
| `schema fork`          | 0/0      | 0/0              | 0/0            | .         | 0/0      |
| `schema init`          | 0/0      | 0/0              | 0/0            | .         | 0/0      |
| `templates`            | 0/0      | .                | 0/0            | 0/0       | 0/0      |
| `config`               | .        | .                | 0/0            | 0/0       | .        |
| `config path`          | 0/0      | .                | 0/0            | .         | 0/0      |
| `config list`          | 0/0      | .                | 0/0            | .         | 0/0      |
| `config get`           | 0/0      | 0/0              | 0/0            | .         | 0/0      |
| `config set`           | 0/0      | 0/0              | 0/0            | .         | 0/0      |
| `config unset`         | 0/0      | 0/0              | 0/0            | .         | 0/0      |
| `config reset`         | 0/0      | .                | 0/0            | .         | 0/0      |
| `config edit`          | 0/0      | .                | 0/0            | .         | 0/0      |
| `config profile`       | 0/0      | .                | 0/0            | 0/0       | 0/0      |
| `completion`           | 0/0      | .                | 0/0            | 0/0       | .        |
| `completion generate`  | 0/0      | .                | 0/0            | 0/0       | 0/0      |
| `completion install`   | 0/0      | .                | 0/0            | 0/0       | 0/0      |
| `completion uninstall` | 0/0      | .                | 0/0            | 0/0       | 0/0      |
| `feedback`             | 0/0      | 0/0              | 0/0            | .         | 0/0      |
| `version`              | 0/0      | .                | 0/0            | .         | 0/0      |
| `install`              | 0/0      | .                | 0/0            | .         | 0/0      |
| `help`                 | 0/0      | .                | .              | 0/0       | 0/0      |
| `__complete`           | 0/0      | 0/0              | 0/0            | 0/0       | 0/0      |
| `check-commit`         | -/0      | .                | -/0            | .         | -/0      |
| `experimental`         | 0/0      | .                | 0/0            | .         | 0/0      |

The rows that read `1/1` are the commands that select a root and print its
failure. Every refusal the binary makes before it selects one (an unknown
option, too many arguments, a missing required argument, `--store-path`,
`list --specs --archived`, `validate --report bogus`, an invalid `new` name)
costs no git on either side, and the commands that select no root (`init`,
`update`, `store`, `workset`, `config`, `completion`, `feedback`, `version`,
`install`, `help`, `templates`, `schema`, `experimental`) cost none either.

**Cells with no twin**, and the rule applied:

- A cospec-only command that selects a root (`migrate`, `apply`, `sync-specs`,
  `sync-blockers`) with a valid argv probes once: it prints the root failure, as
  `status`, `instructions` and `archive` do in the binary. An invalid change
  name there is checked after the root, as the binary's `status --change` and
  `archive` check theirs (both probe), so it probes once as well.
- A refusal by cospec's own grammar (a missing `<type>`, `<change>` or `<slug>`
  where the binary's argument is optional or absent, an unknown option, too many
  arguments) is made by the table parser before any root is selected, so no root
  failure is printed and there is nothing to suggest: no probe.
- `new nosuch my-slug` (a type that is cospec vocabulary) is refused after the
  root, as before, and probes once: its binary twin `new change my-slug` does.
- `check-commit` reads a commit message file and selects no root: no probe.
- `__complete` has a twin that makes no git call, and so does cospec's.

**Unresolved** (an argv whose binary precedence would change the refusal a user
sees; left as it is, with the probe not run for it):

- `cospec new <type> <invalid-slug>` with no root and stores registered. cospec:
  `cospec: No OpenSpec root found in the current directory or its ancestors. Registered stores: my-project. Pass --store <id> to use one, or run cospec init to create a local root.`
  The binary's twin `openspec new change Bad_Slug`:
  `Error: Change name must be lowercase (use kebab-case)`. Both run no git.
- `cospec new change 100-add-feature` with no root and stores registered (the
  digit-leading name the binary accepts; `new <type> 100-add-feature` and
  `new "<type>: 100-add-feature"` probe once in both). cospec:
  `cospec new: invalid slug '100-add-feature' — must match ^[a-z][a-z0-9]*(-[a-z0-9]+)*$`,
  from its own change id, before any root is selected, no git. The binary's twin
  `openspec new change 100-add-feature`: the root failure naming the matching
  store, from one git call. Matching it would put the root failure where cospec
  refuses the name today, so the cell is listed `unresolved` in the matrix and
  asserted both ways (cospec 0, binary 1).
- `cospec show` with no item and no root, stores registered. cospec:
  `cospec show: an item name is required (cospec show <change-or-spec>)`, no
  git. The binary: the root failure naming the matching store, from one git call
  (the `*` cell). cospec refuses the missing item itself, before any root, so a
  probe there would feed a message never printed; matching the binary would show
  the root failure where cospec shows the missing item today. The contract test
  asserts both counts, so the day the binary stops probing here the cell fails
  and is removed.

## Operational surface

- One new child process: `git -C <invocation directory> remote get-url origin`,
  started in that directory. It runs only when a command finds no root and
  stores are registered, never for `templates` or `schema`. It reads local git
  config only, so it makes no network call and starts no credential prompt. It
  is bounded at 15 s (`SIGKILL`) and 16 MiB of output.
- Any `git` on `PATH` works. No version floor applies, because
  `git remote get-url` predates every git still in use. An absent `git` means no
  suggestion, not an error. No new dependency, secret or binary ships, and the
  standalone binary, npm, mise and Nix installs are unchanged.
- Interactive output changes in one place. In a repository whose `origin` name
  matches a registered store, the no-root error's message and `Fix:` line name
  that store. A probe that hits its bounds adds one runtime warning line on
  stderr, on the commands and in the modes where the binary's reaches stderr
  (D3).

## Integration contract

- **Wrapped OpenSpec 1.17.0:** the suggestion's code, target, message and fix
  are the pinned binary's `resolveOpenSpecRoot` output, ported, not relayed. The
  differential rows in `root-resolution.test.ts` and `relayed-remedies.test.ts`
  compare them byte for byte with the binary's in the same repository and
  environment. `cospec doctor --json` carries the same diagnostic in `status`,
  built by cospec's own selection (D8); a row compares it with
  `openspec doctor --json`'s, including behind a `git` that cannot start.
- **`--json` documents:** no key is added, removed or renamed. The suggestion is
  the one `status` diagnostic of the existing failure document, behind the same
  command payload, and the key oracle's rows are unaffected.
- **Remedy text:** the two sentences name no bare `openspec` command, so they
  get no `remedies.ts` entry and no `remedy-sources.ts` entry. The enumeration
  test's pattern does not match the path `openspec/config.yaml`.
- **Git:** the probe's contract is git's exit status and its stdout. Exit 0 with
  a non-empty line means an origin URL, and anything else means no origin. The
  six repository-location variables are removed from the probe's environment
  only. cospec's own process environment is not edited, and no other spawn goes
  through this module.

## Risks / Trade-offs

- [A failing no-root command now spawns git once] → The spawn happens only on
  the error path with stores registered. It reads local config only (no network
  access) and is bounded at 15 s. This matches the binary, which spawns the same
  probe in the same case.
- [`cospec doctor` in a rootless repository could probe twice, once natively and
  once inside the wrapped `openspec doctor`, doubling the wait and the warning
  when git hangs, and the wrapped probe runs under Bun] → Doctor takes its own
  selection's diagnostic and does not run the wrapped call for this failure
  (D8), so there is one probe, cospec's, and one warning, on cospec's stderr and
  as one `openspec-stderr` WARNING finding.
- [A suggestion could point at the wrong org's store when two orgs share a
  repository name] → It is only a suggestion. The command still fails and
  nothing is written. The user must opt in with `--store` or a `store:` line.
- [Under Bun the warning's rendering is Bun's] → The text and the warning name
  are upstream's. Tests assert those, not the runtime's prefix.
